using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using Jellyfin.Plugin.JellyChat.Configuration;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;

namespace Jellyfin.Plugin.JellyChat.Voice
{
    public sealed class SileroVad : IDisposable
    {
        public const int SampleRate = 16000;
        public const int WindowSamples = 512;
        public const int StateLength = 2 * 1 * 128;

        private readonly InferenceSession _session;
        private readonly object _lock = new();
        private readonly long[] _srData = { SampleRate };

        public SileroVad(string modelPath, VadExecutionProvider provider)
        {
            EnsureNativeRuntime();
            _session = new InferenceSession(modelPath, BuildOptions(provider));
        }

        private static int _nativeReady;

        private static void EnsureNativeRuntime()
        {
            if (Interlocked.Exchange(ref _nativeReady, 1) == 1)
            {
                return;
            }

            if (!(RuntimeInformation.IsOSPlatform(OSPlatform.Windows) && RuntimeInformation.ProcessArchitecture == Architecture.X64))
            {
                return;
            }

            const string resourceName = "Jellyfin.Plugin.JellyChat.native.onnxruntime.win-x64.dll";
            Assembly assembly = typeof(SileroVad).GetTypeInfo().Assembly;

            using Stream? resource = assembly.GetManifestResourceStream(resourceName);
            if (resource is null)
            {
                return;
            }

            string nativePath = Path.Combine(Path.GetTempPath(), "jellychat_onnxruntime.dll");
            if (!File.Exists(nativePath) || new FileInfo(nativePath).Length != resource.Length)
            {
                using var file = new FileStream(nativePath, FileMode.Create, FileAccess.Write, FileShare.Read);
                resource.CopyTo(file);
            }

            NativeLibrary.SetDllImportResolver(typeof(InferenceSession).Assembly, (libraryName, _, _) =>
                libraryName.Contains("onnxruntime", StringComparison.OrdinalIgnoreCase)
                    ? NativeLibrary.Load(nativePath)
                    : IntPtr.Zero);
        }

        public static float[] CreateState() => new float[StateLength];

        private static SessionOptions BuildOptions(VadExecutionProvider provider)
        {
            SessionOptions options = new SessionOptions
            {
                GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL,
                InterOpNumThreads = 1,
                IntraOpNumThreads = 1
            };

            try
            {
                switch (provider)
                {
                    case VadExecutionProvider.DirectMl:
                        options.AppendExecutionProvider_DML(0);
                        break;
                    case VadExecutionProvider.Cuda:
                        options.AppendExecutionProvider_CUDA(0);
                        break;
                    default:
                        break;
                }
            }
            catch (Exception)
            {
                Console.Error.WriteLine("Failed to build options.");
            }

            return options;
        }

        public float Process(ReadOnlySpan<float> frame, float[] state)
        {
            lock (_lock)
            {
                DenseTensor<float> inputTensor = new DenseTensor<float>(new[] { 1, WindowSamples });
                Span<float> span = inputTensor.Buffer.Span;
                int copy = Math.Min(frame.Length, WindowSamples);
                for (int i = 0; i < copy; i++)
                {
                    span[i] = frame[i];
                }

                DenseTensor<float> stateTensor = new DenseTensor<float>(state, new[] { 2, 1, 128 });
                DenseTensor<long> srTensor = new DenseTensor<long>(_srData, new[] { 1 });

                List<NamedOnnxValue> inputs = new List<NamedOnnxValue>
                {
                    NamedOnnxValue.CreateFromTensor("input", inputTensor),
                    NamedOnnxValue.CreateFromTensor("state", stateTensor),
                    NamedOnnxValue.CreateFromTensor("sr", srTensor)
                };

                using var results = _session.Run(inputs);
                float probability = 0f;

                foreach (DisposableNamedOnnxValue? result in results)
                {
                    if (string.Equals(result.Name, "output", StringComparison.Ordinal))
                    {
                        probability = result.AsTensor<float>().GetValue(0);
                    }
                    else if (string.Equals(result.Name, "stateN", StringComparison.Ordinal))
                    {
                        Tensor<float>? next = result.AsTensor<float>();
                        int index = 0;
                        foreach (float value in next)
                        {
                            if (index >= StateLength)
                            {
                                break;
                            }

                            state[index++] = value;
                        }
                    }
                }

                return probability;
            }
        }

        public void Dispose()
        {
            _session.Dispose();
        }
    }
}


