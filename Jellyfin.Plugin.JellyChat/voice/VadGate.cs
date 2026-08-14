using System;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public sealed class VadGate
    {
        private readonly double _threshold;
        private readonly int _minSpeechFrames;
        private readonly int _hangoverFrames;

        private bool _open;
        private int _speechRun;
        private int _silenceRun;

        public VadGate(double threshold, int minSpeechMs, int hangoverMs, int frameMs)
        {
            int safeFrame = Math.Max(1, frameMs);
            _threshold = threshold;
            _minSpeechFrames = Math.Max(1, minSpeechMs / safeFrame);
            _hangoverFrames = Math.Max(0, hangoverMs / safeFrame);
        }

        public bool IsOpen => _open;

        public bool Update(float probability)
        {
            bool isSpeech = probability >= _threshold;

            if (isSpeech)
            {
                _speechRun++;
                _silenceRun = 0;
                if (_speechRun >= _minSpeechFrames)
                {
                    _open = true;
                }
            }
            else
            {
                _silenceRun++;
                _speechRun = 0;
                if (_open && _silenceRun > _hangoverFrames)
                {
                    _open = false;
                }
            }

            return _open;
        }
    }
}