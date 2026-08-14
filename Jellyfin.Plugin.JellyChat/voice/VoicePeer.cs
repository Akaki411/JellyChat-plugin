using System;
using System.Collections.Generic;
using System.Linq;
using SIPSorcery.Net;
using SIPSorceryMedia.Abstractions;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public sealed class VoicePeer : IDisposable
    {
        public const int OpusPayloadType = 111;
        public const int OpusClockRate = 48000;
        public const uint FrameDurationRtp = 960;

        private readonly OpusVadAnalyzer _analyzer;
        private AudioStream[] _slotStreams = Array.Empty<AudioStream>();

        public VoicePeer(string peerId, Guid userId, string userName, string sessionId, RTCPeerConnection connection, OpusVadAnalyzer analyzer)
        {
            PeerId = peerId;
            UserId = userId;
            UserName = userName;
            SessionId = sessionId;
            Connection = connection;
            _analyzer = analyzer;
        }

        public string PeerId { get; }

        public Guid UserId { get; }

        public string UserName { get; }

        public string SessionId { get; }

        public RTCPeerConnection Connection { get; }

        public int Slot { get; set; } = -1;

        public bool Speaking { get; private set; }

        public int SlotCapacity => _slotStreams.Length;

        public static AudioFormat CreateOpusFormat() =>
            new AudioFormat(AudioCodecsEnum.OPUS, OpusPayloadType, OpusClockRate, 2, "minptime=10;useinbandfec=1");

        public void BindSlots()
        {
            _slotStreams = Connection.AudioStreamList
                .Where(stream => stream.LocalTrack is not null)
                .ToArray();
        }

        public VadResult AnalyzeMic(ReadOnlySpan<byte> opusPayload)
        {
            VadResult result = _analyzer.Analyze(opusPayload);
            Speaking = result.Open;
            return result;
        }

        public void SendToSlot(int slotIndex, byte[] opusPayload)
        {
            if (slotIndex < 0 || slotIndex >= _slotStreams.Length)
            {
                return;
            }

            try
            {
                _slotStreams[slotIndex].SendAudioFrame(FrameDurationRtp, OpusPayloadType, opusPayload);
            }
            catch (Exception)
            {
                Console.Error.WriteLine($"Error sending opus frame {slotIndex}");
            }
        }

        public void Dispose()
        {
            try
            {
                Connection.close();
            }
            catch (Exception) { }
        }
    }
}