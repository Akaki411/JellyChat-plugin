using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.JellyChat.Configuration
{
    public enum VadExecutionProvider
    {
        Cpu = 0,
        DirectMl = 1,
        Cuda = 2
    }

    public class Configuration : BasePluginConfiguration
    {
        public bool EnableVoiceChat { get; set; }

        public int WebRtcPort { get; set; } = 10443;

        public bool UseVad { get; set; } = true;

        public VadExecutionProvider VadProvider { get; set; } = VadExecutionProvider.Cpu;

        public double VadThreshold { get; set; } = 0.5;

        public int VadMinSpeechMs { get; set; } = 100;

        public int VadHangoverMs { get; set; } = 300;

        public int OpusBitrate { get; set; } = 24000;

        public int MaxParticipants { get; set; } = 10;

        public string AnnouncedIp { get; set; } = string.Empty;

        public string StunServer { get; set; } = "stun:stun.l.google.com:19302";
    }
}