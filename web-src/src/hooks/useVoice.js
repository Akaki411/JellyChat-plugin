import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceEngine } from '../lib/voice-engine.js'
import { fetchVoiceConfig } from '../lib/voice-config.js'
import { subscribeVoiceControl } from '../lib/voice-roster.js'
import { logDebug, showLocalToast } from '../lib/api.js'
import i18n from '../i18n/index.js'

// Owns a single VoiceEngine for the chat and exposes voice state + actions to the UI.
// Per-frame audio levels are delivered through a subscribe function (not React state) so
// only the small meter components re-render at ~15 fps, never the whole chat.
export const useVoice = ({ enabled = true } = {}) =>
{
    const [config, setConfig] = useState(null)
    const [status, setStatus] = useState('idle')
    const [participants, setParticipants] = useState([])
    const [joined, setJoined] = useState(false)
    const [muted, setMutedState] = useState(true)
    const [selfGain, setSelfGainState] = useState(1)
    const [noiseSuppression, setNsState] = useState(true)
    const [devices, setDevices] = useState([])
    const [currentDevice, setCurrentDevice] = useState('')

    const engineRef = useRef(null)
    const levelListeners = useRef(new Set())
    const lastLevels = useRef({ self: 0, levels: {}, speaking: {}, selfSpeaking: false })

    const getEngine = useCallback(() =>
    {
        if (!engineRef.current)
        {
            const engine = new VoiceEngine()
            engine.setCallbacks({
                onStatus: setStatus,
                onParticipants: setParticipants,
                onLevels: (levels) =>
                {
                    lastLevels.current = levels
                    levelListeners.current.forEach((fn) =>
                    {
                        try { fn(levels) } catch (err) { /* ignore listener error */ }
                    })
                }
            })
            engineRef.current = engine
        }
        return engineRef.current
    }, [])

    useEffect(() =>
    {
        if (!enabled)
        {
            setConfig({ Enabled: false })
            return undefined
        }

        let alive = true
        fetchVoiceConfig().then((c) => { if (alive) setConfig(c) })
        return () => { alive = false }
    }, [enabled])

    const available = Boolean(config && config.Enabled)

    useEffect(() =>
    {
        if (!available) return undefined
        return subscribeVoiceControl((roster) =>
        {
            if (engineRef.current) engineRef.current.applyRoster(roster)
        })
    }, [available])

    useEffect(() => () =>
    {
        if (engineRef.current) engineRef.current.leave()
    }, [])

    const join = useCallback(async () =>
    {
        const engine = getEngine()
        await engine.join({ sessionId: '', config, selfGain, noiseSuppression, deviceId: currentDevice })
        engine.setMuted(false)
        setJoined(true)
        setMutedState(false)

        try
        {
            const list = await VoiceEngine.listInputDevices()
            setDevices(list)
        }
        catch (err)
        {
            logDebug('Failed to list input devices', err)
        }
    }, [getEngine, config, selfGain, noiseSuppression, currentDevice])

    const toggleMic = useCallback(async () =>
    {
        if (!available) return

        if (!joined)
        {
            if (!VoiceEngine.isMicSupported())
            {
                showLocalToast(i18n.t('voice.insecure'), i18n.t('voice.micOn'))
                return
            }

            try { await join() }
            catch (err) { logDebug('Voice join failed', err) }
            return
        }

        const next = !muted
        setMutedState(next)
        if (engineRef.current) engineRef.current.setMuted(next)
    }, [available, joined, muted, join])

    const leave = useCallback(async () =>
    {
        if (engineRef.current) await engineRef.current.leave()
        setJoined(false)
        setMutedState(true)
        setParticipants([])
    }, [])

    const setSelfGain = useCallback((value) =>
    {
        setSelfGainState(value)
        if (engineRef.current) engineRef.current.setSelfGain(value)
    }, [])

    const setNoiseSuppression = useCallback(async (value) =>
    {
        setNsState(value)
        if (engineRef.current) await engineRef.current.setNoiseSuppression(value)
    }, [])

    const setDevice = useCallback(async (id) =>
    {
        setCurrentDevice(id)
        if (engineRef.current && joined)
        {
            try { await engineRef.current.setInputDevice(id) }
            catch (err) { logDebug('Failed to switch input device', err) }
        }
    }, [joined])

    const setUserVolume = useCallback((slot, value) =>
    {
        if (engineRef.current) engineRef.current.setUserVolume(slot, value)
    }, [])

    const setUserMuted = useCallback((slot, value) =>
    {
        if (engineRef.current) engineRef.current.setUserMuted(slot, value)
    }, [])

    const subscribeLevels = useCallback((fn) =>
    {
        levelListeners.current.add(fn)
        fn(lastLevels.current)
        return () => levelListeners.current.delete(fn)
    }, [])

    return {
        available,
        micSupported: VoiceEngine.isMicSupported(),
        status,
        connecting: status === 'connecting',
        joined,
        micOn: joined && !muted,
        muted,
        participants,
        selfGain,
        noiseSuppression,
        devices,
        currentDevice,
        toggleMic,
        leave,
        setSelfGain,
        setNoiseSuppression,
        setDevice,
        setUserVolume,
        setUserMuted,
        subscribeLevels
    }
}
