using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public sealed class VoiceRoom
    {
        public string GroupId { get; }

        public int Capacity { get; }

        public int Count => _peers.Count;

        private readonly ConcurrentDictionary<string, VoicePeer> _peers = new(StringComparer.Ordinal);
        private readonly bool[] _slotTaken;
        private readonly object _slotLock = new();

        public VoiceRoom(string groupId, int maxParticipants)
        {
            GroupId = groupId;
            Capacity = Math.Max(1, maxParticipants);
            _slotTaken = new bool[Capacity];
        }

        public bool TryAdd(VoicePeer peer)
        {
            lock (_slotLock)
            {
                int slot = Array.IndexOf(_slotTaken, false);
                if (slot < 0)
                {
                    return false;
                }

                _slotTaken[slot] = true;
                peer.Slot = slot;
            }

            _peers[peer.PeerId] = peer;
            return true;
        }

        public VoicePeer? Remove(string peerId)
        {
            if (!_peers.TryRemove(peerId, out VoicePeer? peer))
            {
                return null;
            }

            lock (_slotLock)
            {
                if (peer.Slot >= 0 && peer.Slot < _slotTaken.Length)
                {
                    _slotTaken[peer.Slot] = false;
                }
            }

            return peer;
        }

        public VoicePeer? Get(string peerId) => _peers.TryGetValue(peerId, out VoicePeer? peer) ? peer : null;

        public IReadOnlyCollection<VoicePeer> Peers => _peers.Values.ToArray();

        public void Relay(VoicePeer speaker, byte[] opusPayload)
        {
            int slot = speaker.Slot;
            if (slot < 0)
            {
                return;
            }

            foreach (VoicePeer listener in _peers.Values)
            {
                if (ReferenceEquals(listener, speaker))
                {
                    continue;
                }

                listener.SendToSlot(slot, opusPayload);
            }
        }

        public IReadOnlyList<VoiceRosterEntry> BuildRoster() =>
            _peers.Values
                .Select(p => new VoiceRosterEntry(p.PeerId, p.UserId.ToString("N"), p.UserName, p.Slot, p.Speaking))
                .OrderBy(e => e.Slot)
                .ToList();
    }

    public readonly record struct VoiceRosterEntry(string PeerId, string UserId, string UserName, int Slot, bool Speaking);
}

