using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyChat.Configuration;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using Microsoft.Extensions.Logging;
using SIPSorcery.Net;
using SIPSorcery.Sys;
using SIPSorceryMedia.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public readonly record struct VoiceCreateResult(string PeerId, string AnswerSdp, int Slot);

    public sealed class VoiceRoomManager : IDisposable
    {
        private const string ModelFileName = "silero_vad.onnx";
        public const string VoiceCommandHeader = "JellyChatVoice";

        private readonly ILogger<VoiceRoomManager> _logger;
        private readonly ISessionManager _sessionManager;
        private readonly ConcurrentDictionary<string, VoiceRoom> _rooms = new(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, string> _peerGroups = new(StringComparer.Ordinal);
        private readonly object _vadLock = new();

        private SileroVad? _vad;
        private bool _vadInitFailed;

        public VoiceRoomManager(ILogger<VoiceRoomManager> logger, ISessionManager sessionManager)
        {
            _logger = logger;
            _sessionManager = sessionManager;
        }

        private static Configuration.Configuration Config => Plugin.Instance?.Configuration ?? new Configuration.Configuration();

        public async Task<VoiceCreateResult?> CreatePeerAsync(string groupId, Guid userId, string userName, string sessionId, string offerSdp)
        {
            Configuration.Configuration config = Config;
            if (!config.EnableVoiceChat)
            {
                return null;
            }

            VoiceRoom room = _rooms.GetOrAdd(groupId, id => new VoiceRoom(id, config.MaxParticipants));
            if (room.Count >= room.Capacity)
            {
                _logger.LogWarning("JellyChat voice room {Group} is full ({Capacity}).", groupId, room.Capacity);
                return null;
            }

            RTCConfiguration rtcConfig = new RTCConfiguration
            {
                iceServers = string.IsNullOrWhiteSpace(config.StunServer)
                    ? new List<RTCIceServer>()
                    : new List<RTCIceServer> { new RTCIceServer { urls = config.StunServer } }
            };

            // SIPSorcery's PortRange requires an even start port (RTP on even, RTCP on the
            // following odd port), so round the configured port down to the nearest even value.
            int startPort = config.WebRtcPort - (config.WebRtcPort % 2);
            int endPort = Math.Min(65534, startPort + (Math.Max(1, config.MaxParticipants) * 4));
            PortRange portRange = new PortRange(startPort, endPort, false, null);
            RTCPeerConnection pc = new RTCPeerConnection(rtcConfig, 0, portRange, false);

            for (int i = 0; i < room.Capacity; i++)
            {
                MediaStreamTrack track = new MediaStreamTrack(
                    new List<AudioFormat> { VoicePeer.CreateOpusFormat() },
                    MediaStreamStatusEnum.SendOnly);
                pc.addTrack(track);
            }

            string peerId = Guid.NewGuid().ToString("N");
            VoicePeer peer = new VoicePeer(peerId, userId, userName, sessionId, pc, CreateAnalyzer());

            pc.OnRtpPacketReceived += (endpoint, media, packet) =>
            {
                if (media != SDPMediaTypesEnum.audio || packet?.Payload is null)
                {
                    return;
                }

                VadResult result = peer.AnalyzeMic(packet.Payload);
                if (result.Open)
                {
                    room.Relay(peer, packet.Payload);
                }
            };

            pc.onconnectionstatechange += state =>
            {
                if (state is RTCPeerConnectionState.closed or RTCPeerConnectionState.disconnected or RTCPeerConnectionState.failed)
                {
                    RemovePeer(groupId, peerId);
                }
            };

            SetDescriptionResultEnum setResult = pc.setRemoteDescription(new RTCSessionDescriptionInit { type = RTCSdpType.offer, sdp = offerSdp });
            if (setResult != SetDescriptionResultEnum.OK)
            {
                _logger.LogWarning("JellyChat voice: setRemoteDescription failed ({Result}).", setResult);
                pc.close();
                return null;
            }

            RTCSessionDescriptionInit answer = pc.createAnswer(null);
            await pc.setLocalDescription(answer).ConfigureAwait(false);
            await WaitForIceGatheringAsync(pc, 2000).ConfigureAwait(false);

            if (!room.TryAdd(peer))
            {
                pc.close();
                return null;
            }

            peer.BindSlots();
            _peerGroups[peerId] = groupId;
            BroadcastRoster(room);

            string answerSdp = pc.localDescription?.sdp?.ToString() ?? answer.sdp;
            return new VoiceCreateResult(peerId, answerSdp, peer.Slot);
        }

        public void LeavePeer(string peerId)
        {
            if (_peerGroups.TryGetValue(peerId, out string? groupId))
            {
                RemovePeer(groupId, peerId);
            }
        }

        public void RemovePeer(string groupId, string peerId)
        {
            _peerGroups.TryRemove(peerId, out _);

            if (!_rooms.TryGetValue(groupId, out VoiceRoom? room))
            {
                return;
            }

            VoicePeer? peer = room.Remove(peerId);
            if (peer is null)
            {
                return;
            }

            peer.Dispose();

            if (room.Count == 0)
            {
                _rooms.TryRemove(groupId, out _);
            }
            else
            {
                BroadcastRoster(room);
            }
        }

        private static async Task WaitForIceGatheringAsync(RTCPeerConnection pc, int timeoutMs)
        {
            if (pc.iceGatheringState == RTCIceGatheringState.complete)
            {
                return;
            }

            TaskCompletionSource<bool> completed = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            void Handler(RTCIceGatheringState state)
            {
                if (state == RTCIceGatheringState.complete)
                {
                    completed.TrySetResult(true);
                }
            }

            pc.onicegatheringstatechange += Handler;
            try
            {
                if (pc.iceGatheringState == RTCIceGatheringState.complete)
                {
                    completed.TrySetResult(true);
                }

                await Task.WhenAny(completed.Task, Task.Delay(timeoutMs)).ConfigureAwait(false);
            }
            finally
            {
                pc.onicegatheringstatechange -= Handler;
            }
        }

        private void BroadcastRoster(VoiceRoom room)
        {
            IReadOnlyList<VoiceRosterEntry> roster = room.BuildRoster();
            string json = JsonSerializer.Serialize(new
            {
                Type = "roster",
                GroupId = room.GroupId,
                Peers = roster
            });

            foreach (VoicePeer peer in room.Peers)
            {
                var command = new GeneralCommand { Name = GeneralCommandType.DisplayMessage };
                command.Arguments["Header"] = VoiceCommandHeader;
                command.Arguments["Text"] = json;
                command.Arguments["TimeoutMs"] = "100";

                try
                {
                    _ = _sessionManager.SendGeneralCommand(peer.SessionId, peer.SessionId, command, CancellationToken.None);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "JellyChat voice: failed to send roster to session {Session}.", peer.SessionId);
                }
            }
        }

        public OpusVadAnalyzer CreateAnalyzer()
        {
            Configuration.Configuration config = Config;
            if (!config.UseVad || !TryGetVad(out SileroVad? vad))
            {
                return new OpusVadAnalyzer(false, null, null);
            }

            VadGate gate = new VadGate(
                config.VadThreshold,
                config.VadMinSpeechMs,
                config.VadHangoverMs,
                frameMs: SileroVad.WindowSamples * 1000 / SileroVad.SampleRate);

            return new OpusVadAnalyzer(true, vad, gate);
        }

        private bool TryGetVad(out SileroVad? vad)
        {
            if (_vad is not null)
            {
                vad = _vad;
                return true;
            }

            if (_vadInitFailed)
            {
                vad = null;
                return false;
            }

            lock (_vadLock)
            {
                if (_vad is null && !_vadInitFailed)
                {
                    try
                    {
                        string? modelPath = LocateModel();
                        if (modelPath is null)
                        {
                            _vadInitFailed = true;
                            _logger.LogWarning("JellyChat: '{Model}' not found next to the plugin; audio will be relayed unfiltered.", ModelFileName);
                        }
                        else
                        {
                            _vad = new SileroVad(modelPath, Config.VadProvider);
                            _logger.LogInformation("JellyChat: Silero VAD loaded ({Provider}).", Config.VadProvider);
                        }
                    }
                    catch (Exception ex)
                    {
                        _vadInitFailed = true;
                        _logger.LogError(ex, "JellyChat: failed to load Silero VAD; audio will be relayed unfiltered.");
                    }
                }
            }

            vad = _vad;
            return _vad is not null;
        }

        private static string? LocateModel()
        {
            string? pluginDir = Path.GetDirectoryName(typeof(VoiceRoomManager).Assembly.Location);
            if (string.IsNullOrEmpty(pluginDir))
            {
                return null;
            }

            string path = Path.Combine(pluginDir, ModelFileName);
            return File.Exists(path) ? path : null;
        }

        public void Dispose()
        {
            foreach (VoiceRoom room in _rooms.Values)
            {
                foreach (VoicePeer peer in room.Peers)
                {
                    peer.Dispose();
                }
            }

            _rooms.Clear();
            _vad?.Dispose();
            _vad = null;
        }
    }
}
