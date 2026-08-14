namespace Jellyfin.Plugin.JellyChat.Models
{
    public class VoiceOfferRequest
    {
        public string? SenderSessionId { get; set; }

        public string? Sdp { get; set; }
    }

    public class VoiceOfferResponse
    {
        public string PeerId { get; set; } = string.Empty;

        public string Sdp { get; set; } = string.Empty;

        public int Slot { get; set; }
    }

    public class VoiceLeaveRequest
    {
        public string? PeerId { get; set; }
    }
}