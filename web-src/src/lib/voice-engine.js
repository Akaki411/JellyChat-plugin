import { logDebug } from './api.js'
import { sendOffer, sendLeave } from './voice-signaling.js'

const MIC_SAMPLE_RATE = 16000
const METER_INTERVAL_MS = 66
const SPEAK_THRESHOLD = 0.045
const ICE_TIMEOUT_MS = 2500

const AudioContextClass = window.AudioContext || window.webkitAudioContext

const rms = (analyser, scratch) =>
{
    analyser.getByteTimeDomainData(scratch)
    let sum = 0
    for (let i = 0; i < scratch.length; i += 1)
    {
        const x = (scratch[i] - 128) / 128
        sum += x * x
    }
    return Math.sqrt(sum / scratch.length)
}

const waitIceGathering = (pc, timeoutMs) =>
{
    if (pc.iceGatheringState === 'complete') return Promise.resolve()

    return new Promise((resolve) =>
    {
        const done = () =>
        {
            pc.removeEventListener('icegatheringstatechange', check)
            window.clearTimeout(timer)
            resolve()
        }
        const check = () => { if (pc.iceGatheringState === 'complete') done() }
        const timer = window.setTimeout(done, timeoutMs)
        pc.addEventListener('icegatheringstatechange', check)
        check()
    })
}

// Owns the whole client audio pipeline for one voice session:
//   mic capture → (noise suppression) → gain(0–200%) → RTCPeerConnection,
//   and per remote slot: track → gain(0–200%)/mute → speakers, with level metering.
// Framework-agnostic; a React hook wires the callbacks.
export class VoiceEngine
{
    constructor()
    {
        this.status = 'idle'
        this.callbacks = {}

        this.pc = null
        this.config = null
        this.groupId = ''
        this.sessionId = ''
        this.peerId = ''
        this.selfSlot = -1

        this.deviceId = ''
        this.selfGain = 1
        this.muted = false
        this.noiseSuppression = true

        this.micStream = null
        this.micCtx = null
        this.micSource = null
        this.selfGainNode = null
        this.selfAnalyser = null
        this.micDest = null
        this.processedTrack = null
        this.nsHandle = null
        this.nsNode = null

        this.playCtx = null
        this.slots = []
        this.roster = new Map()

        this._meterTimer = 0
        this._selfScratch = null
    }

    setCallbacks(callbacks)
    {
        this.callbacks = callbacks || {}
    }

    _setStatus(status)
    {
        this.status = status
        if (this.callbacks.onStatus) this.callbacks.onStatus(status)
    }

    async join({ sessionId, config, deviceId = '', selfGain = 1, noiseSuppression = true })
    {
        this.sessionId = sessionId || ''
        this.config = config
        this.deviceId = deviceId
        this.selfGain = selfGain
        this.noiseSuppression = noiseSuppression

        this._setStatus('connecting')

        try
        {
            await this._buildMicGraph()
            if (noiseSuppression) await this._enableNoiseSuppression()

            this.playCtx = new AudioContextClass()
            await this.playCtx.resume()

            const iceServers = config && config.StunServer ? [{ urls: config.StunServer }] : []
            this.pc = new RTCPeerConnection({ iceServers })

            this.pc.addTrack(this.processedTrack, this.micDest.stream)

            const slotCount = Math.max(1, (config && config.MaxParticipants) || 8)
            this.slots = new Array(slotCount).fill(null)
            for (let i = 0; i < slotCount; i += 1)
            {
                this.pc.addTransceiver('audio', { direction: 'recvonly' })
            }

            this.pc.onconnectionstatechange = () =>
            {
                const state = this.pc ? this.pc.connectionState : 'closed'
                if (state === 'connected') this._setStatus('connected')
                else if (state === 'failed') this._setStatus('failed')
                else if (state === 'disconnected' || state === 'closed') this._setStatus('idle')
            }

            const offer = await this.pc.createOffer()
            await this.pc.setLocalDescription(offer)
            await waitIceGathering(this.pc, ICE_TIMEOUT_MS)

            const answer = await sendOffer(this.sessionId, this.pc.localDescription.sdp)
            if (!answer || !answer.Sdp)
            {
                throw new Error('No SDP answer from server')
            }

            this.peerId = answer.PeerId || ''
            this.selfSlot = typeof answer.Slot === 'number' ? answer.Slot : -1

            await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.Sdp })
            this._applyOpusBitrate()
            this._bindReceiveSlots()
            this._startMeter()
            this._setStatus('connected')
        }
        catch (err)
        {
            logDebug('Voice join failed', err)
            await this.leave()
            this._setStatus('failed')
            throw err
        }
    }

    async _buildMicGraph()
    {
        if (!VoiceEngine.isMicSupported())
        {
            const error = new Error('Microphone is unavailable: an insecure context (plain HTTP over a LAN IP) blocks getUserMedia. Use HTTPS or localhost.')
            error.code = 'INSECURE_CONTEXT'
            throw error
        }

        const audio = {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: true
        }
        if (this.deviceId) audio.deviceId = { exact: this.deviceId }

        this.micStream = await navigator.mediaDevices.getUserMedia({ audio })

        this.micCtx = new AudioContextClass({ sampleRate: MIC_SAMPLE_RATE })
        await this.micCtx.resume()

        this.micSource = this.micCtx.createMediaStreamSource(this.micStream)
        this.selfGainNode = this.micCtx.createGain()
        this.selfGainNode.gain.value = this.selfGain
        this.selfAnalyser = this.micCtx.createAnalyser()
        this.selfAnalyser.fftSize = 512
        this._selfScratch = new Uint8Array(this.selfAnalyser.fftSize)
        this.micDest = this.micCtx.createMediaStreamDestination()

        this._connectMicChain()
        this.processedTrack = this.micDest.stream.getAudioTracks()[0]
        this.processedTrack.enabled = !this.muted
    }

    _connectMicChain()
    {
        try { this.micSource.disconnect() } catch (err) { /* not connected yet */ }
        if (this.nsNode) { try { this.nsNode.disconnect() } catch (err) { /* ignore */ } }
        try { this.selfGainNode.disconnect() } catch (err) { /* ignore */ }

        let head = this.micSource
        if (this.nsNode)
        {
            head.connect(this.nsNode)
            head = this.nsNode
        }
        head.connect(this.selfGainNode)
        this.selfGainNode.connect(this.selfAnalyser)
        this.selfGainNode.connect(this.micDest)
    }

    async _enableNoiseSuppression()
    {
        if (this.nsNode || !this.micCtx) return

        // The noise-suppression worklet ships large Wasm + model assets, so it must NOT be
        // bundled into the injected client. It is loaded at runtime from assets served by
        // the plugin (URL provided via window.__JELLYCHAT_NS_URL). Until those assets are
        // available the mic simply passes through unprocessed.
        const url = window.__JELLYCHAT_NS_URL
        if (!url)
        {
            logDebug('Noise suppression asset URL not configured; using raw microphone')
            return
        }

        try
        {
            const module = await import(/* @vite-ignore */ url)
            this.nsHandle = await module.createNoiseSuppressionAudioWorklet(this.micCtx, { bypassUntilReady: true })
            this.nsNode = this.nsHandle.node
            this._connectMicChain()
        }
        catch (err)
        {
            logDebug('Noise suppression unavailable, using raw microphone', err)
            this.nsHandle = null
            this.nsNode = null
        }
    }

    _disableNoiseSuppression()
    {
        if (this.nsHandle)
        {
            try { this.nsHandle.dispose() } catch (err) { /* ignore */ }
        }
        this.nsHandle = null
        this.nsNode = null
        if (this.micSource) this._connectMicChain()
    }

    _applyOpusBitrate()
    {
        const bitrate = this.config && this.config.OpusBitrate
        if (!bitrate || !this.pc) return

        const sender = this.pc.getSenders().find((s) => s.track && s.track.kind === 'audio')
        if (!sender || !sender.getParameters) return

        try
        {
            const params = sender.getParameters()
            if (!params.encodings || params.encodings.length === 0) params.encodings = [{}]
            params.encodings[0].maxBitrate = bitrate
            sender.setParameters(params).catch((err) => logDebug('setParameters failed', err))
        }
        catch (err)
        {
            logDebug('Opus bitrate hint failed', err)
        }
    }

    _bindReceiveSlots()
    {
        const slotTransceivers = this.pc.getTransceivers()
            .filter((tr) => !(tr.sender && tr.sender.track) && tr.receiver && tr.receiver.track)

        slotTransceivers.forEach((tr, index) =>
        {
            if (index >= this.slots.length) return
            this._attachSlot(index, tr.receiver.track)
        })
    }

    _attachSlot(index, track)
    {
        const stream = new MediaStream([track])

        // Chrome needs the remote track attached to a (muted) element for Web Audio to pull it.
        const audioEl = new Audio()
        audioEl.srcObject = stream
        audioEl.muted = true
        audioEl.autoplay = true
        audioEl.play().catch(() => { /* autoplay may defer until gesture */ })

        const source = this.playCtx.createMediaStreamSource(stream)
        const gain = this.playCtx.createGain()
        gain.gain.value = 1
        const analyser = this.playCtx.createAnalyser()
        analyser.fftSize = 512

        source.connect(gain)
        gain.connect(this.playCtx.destination)
        gain.connect(analyser)

        this.slots[index] = {
            track,
            stream,
            audioEl,
            source,
            gain,
            analyser,
            scratch: new Uint8Array(analyser.fftSize),
            volume: 1,
            muted: false
        }
    }

    applyRoster(message)
    {
        this.roster = new Map()
        for (const entry of message.Peers)
        {
            this.roster.set(entry.Slot, entry)
        }
        this._emitParticipants()
    }

    _emitParticipants()
    {
        if (!this.callbacks.onParticipants) return

        const participants = []
        this.roster.forEach((entry, slot) =>
        {
            if (entry.PeerId === this.peerId) return
            const slotNode = this.slots[slot]
            participants.push({
                peerId: entry.PeerId,
                userId: entry.UserId,
                userName: entry.UserName,
                slot,
                volume: slotNode ? slotNode.volume : 1,
                muted: slotNode ? slotNode.muted : false
            })
        })
        participants.sort((a, b) => a.slot - b.slot)
        this.callbacks.onParticipants(participants)
    }

    setUserVolume(slot, volume)
    {
        const node = this.slots[slot]
        if (!node) return
        node.volume = volume
        node.gain.gain.value = node.muted ? 0 : volume
        this._emitParticipants()
    }

    setUserMuted(slot, muted)
    {
        const node = this.slots[slot]
        if (!node) return
        node.muted = muted
        node.gain.gain.value = muted ? 0 : node.volume
        this._emitParticipants()
    }

    setMuted(muted)
    {
        this.muted = muted
        if (this.processedTrack) this.processedTrack.enabled = !muted
    }

    setSelfGain(gain)
    {
        this.selfGain = gain
        if (this.selfGainNode) this.selfGainNode.gain.value = gain
    }

    async setNoiseSuppression(enabled)
    {
        this.noiseSuppression = enabled
        if (!this.micCtx) return
        if (enabled) await this._enableNoiseSuppression()
        else this._disableNoiseSuppression()
    }

    async setInputDevice(deviceId)
    {
        this.deviceId = deviceId
        if (!this.micCtx || !this.pc) return

        const audio = {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: true,
            deviceId: deviceId ? { exact: deviceId } : undefined
        }

        const newStream = await navigator.mediaDevices.getUserMedia({ audio })
        const oldStream = this.micStream
        this.micStream = newStream

        try { this.micSource.disconnect() } catch (err) { /* ignore */ }
        this.micSource = this.micCtx.createMediaStreamSource(newStream)
        this._connectMicChain()

        const newTrack = this.micDest.stream.getAudioTracks()[0]
        newTrack.enabled = !this.muted
        this.processedTrack = newTrack

        const sender = this.pc.getSenders().find((s) => s.track && s.track.kind === 'audio')
        if (sender) await sender.replaceTrack(newTrack)

        if (oldStream) oldStream.getTracks().forEach((t) => t.stop())
    }

    _startMeter()
    {
        this._stopMeter()
        this._meterTimer = window.setInterval(() =>
        {
            let self = 0
            if (this.selfAnalyser && !this.muted) self = rms(this.selfAnalyser, this._selfScratch)

            const levels = {}
            const speaking = {}
            for (let i = 0; i < this.slots.length; i += 1)
            {
                const node = this.slots[i]
                if (!node) continue
                const level = node.muted ? 0 : rms(node.analyser, node.scratch)
                levels[i] = level
                speaking[i] = level > SPEAK_THRESHOLD
            }

            if (this.callbacks.onLevels) this.callbacks.onLevels({ self, levels, speaking, selfSpeaking: self > SPEAK_THRESHOLD })
        }, METER_INTERVAL_MS)
    }

    _stopMeter()
    {
        if (this._meterTimer)
        {
            window.clearInterval(this._meterTimer)
            this._meterTimer = 0
        }
    }

    async leave()
    {
        this._stopMeter()

        if (this.peerId)
        {
            try { await sendLeave(this.peerId) } catch (err) { /* best effort */ }
        }

        this._disableNoiseSuppression()

        if (this.pc)
        {
            try { this.pc.close() } catch (err) { /* ignore */ }
            this.pc = null
        }

        for (const node of this.slots)
        {
            if (!node) continue
            try { node.audioEl.pause(); node.audioEl.srcObject = null } catch (err) { /* ignore */ }
            try { node.source.disconnect() } catch (err) { /* ignore */ }
        }
        this.slots = []
        this.roster = new Map()

        if (this.micStream) this.micStream.getTracks().forEach((t) => t.stop())
        this.micStream = null

        for (const ctx of [this.micCtx, this.playCtx])
        {
            if (ctx) { try { await ctx.close() } catch (err) { /* ignore */ } }
        }
        this.micCtx = null
        this.playCtx = null

        this.peerId = ''
        this.selfSlot = -1
        this.processedTrack = null
        this.micSource = null
        this.selfGainNode = null
        this.selfAnalyser = null
        this.micDest = null
    }

    // getUserMedia only exists in a secure context (HTTPS or http://localhost / 127.0.0.1).
    // Over plain HTTP on a LAN IP (e.g. http://192.168.x.x:8096) the browser hides
    // navigator.mediaDevices entirely, so voice capture is impossible there.
    static isMicSupported()
    {
        return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function')
    }

    static async listInputDevices()
    {
        if (!VoiceEngine.isMicSupported()) return []

        try
        {
            const devices = await navigator.mediaDevices.enumerateDevices()
            return devices
                .filter((d) => d.kind === 'audioinput')
                .map((d) => ({ deviceId: d.deviceId, label: d.label || '' }))
        }
        catch (err)
        {
            logDebug('enumerateDevices failed', err)
            return []
        }
    }
}
