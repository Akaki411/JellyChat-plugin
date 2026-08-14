using System;
using Concentus.Structs;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public readonly record struct VadResult(bool Open, bool Onset);

    public sealed class OpusVadAnalyzer
    {
        private const int MaxDecodedSamples = 16000 / 1000 * 120;

        private readonly bool _useVad;
        private readonly SileroVad? _vad;
        private readonly VadGate? _gate;
        private readonly float[]? _state;
        private readonly OpusDecoder? _decoder;
        private readonly float[] _decodeBuffer = new float[MaxDecodedSamples];
        private readonly float[] _window = new float[SileroVad.WindowSamples];

        private int _fill;
        private bool _lastOpen;

        public OpusVadAnalyzer(bool useVad, SileroVad? vad, VadGate? gate)
        {
            _useVad = useVad && vad is not null && gate is not null;
            if (_useVad)
            {
                _vad = vad;
                _gate = gate;
                _state = SileroVad.CreateState();
                _decoder = new OpusDecoder(SileroVad.SampleRate, 1);
            }
        }

        public VadResult Analyze(ReadOnlySpan<byte> opusPayload)
        {
            if (!_useVad)
            {
                return new VadResult(true, false);
            }

            int decoded;
            try
            {
                decoded = _decoder!.Decode(opusPayload, _decodeBuffer.AsSpan(), _decodeBuffer.Length, false);
            }
            catch (Exception)
            {
                return new VadResult(_gate!.IsOpen, false);
            }

            for (int i = 0; i < decoded; i++)
            {
                _window[_fill++] = _decodeBuffer[i];
                if (_fill == SileroVad.WindowSamples)
                {
                    float probability = _vad!.Process(_window, _state!);
                    _gate!.Update(probability);
                    _fill = 0;
                }
            }

            bool open = _gate!.IsOpen;
            bool onset = open && !_lastOpen;
            _lastOpen = open;
            return new VadResult(open, onset);
        }
    }
}