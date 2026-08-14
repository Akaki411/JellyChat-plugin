import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMicrophone, IconMicrophoneOff, IconChevronUp, IconLoader2, IconLogout } from '@tabler/icons-react'
import { SignalMeter } from './SignalMeter.jsx'
import './voice.css'

// Telegram-style microphone toggle for the composer input row, plus a settings popover
// for the local microphone (device, input volume with live signal, noise suppression).
export const MicToggle = ({ voice }) =>
{
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)

    if (!voice || !voice.available) return null

    const {
        micSupported, connecting, joined, micOn, toggleMic, leave,
        selfGain, setSelfGain, noiseSuppression, setNoiseSuppression,
        devices, currentDevice, setDevice, subscribeLevels
    } = voice

    const MicIcon = micOn ? IconMicrophone : IconMicrophoneOff
    const unavailable = !micSupported
    const title = unavailable ? t('voice.insecure') : (micOn ? t('voice.micOff') : t('voice.micOn'))

    return (
        <div className="jc-mic">
            <button
                type="button"
                className={`jc-mic__btn${micOn ? ' jc-mic__btn--on' : ''}${unavailable ? ' jc-mic__btn--warn' : ''}`}
                onClick={toggleMic}
                title={title}
                aria-label={title}
                aria-pressed={micOn}
            >
                {connecting ? <IconLoader2 size={20} className="jc-spin" /> : <MicIcon size={20} />}
            </button>

            {joined && (
                <button
                    type="button"
                    className="jc-mic__caret"
                    onClick={() => setOpen((prev) => !prev)}
                    title={t('voice.micSettings')}
                    aria-label={t('voice.micSettings')}
                >
                    <IconChevronUp size={14} />
                </button>
            )}

            {open && joined && (
                <div className="jc-pop jc-mic__pop">
                    <div className="jc-pop__group">
                        <label className="jc-pop__label">{t('voice.device')}</label>
                        <select
                            className="jc-pop__select"
                            value={currentDevice}
                            onChange={(event) => setDevice(event.target.value)}
                        >
                            <option value="">{t('voice.defaultDevice')}</option>
                            {devices.map((device) => (
                                <option key={device.deviceId} value={device.deviceId}>
                                    {device.label || t('voice.microphone')}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="jc-pop__group">
                        <label className="jc-pop__label">
                            {t('voice.myVolume')} · {Math.round(selfGain * 100)}%
                        </label>
                        <div className="jc-vol">
                            <SignalMeter subscribeLevels={subscribeLevels} slot={-1} />
                            <input
                                type="range"
                                min="0"
                                max="2"
                                step="0.05"
                                value={selfGain}
                                onChange={(event) => setSelfGain(parseFloat(event.target.value))}
                                aria-label={t('voice.myVolume')}
                            />
                        </div>
                    </div>

                    <label className="jc-pop__check">
                        <input
                            type="checkbox"
                            checked={noiseSuppression}
                            onChange={(event) => setNoiseSuppression(event.target.checked)}
                        />
                        <span>{t('voice.noiseSuppression')}</span>
                    </label>

                    <button type="button" className="jc-pop__leave" onClick={leave}>
                        <IconLogout size={16} />
                        <span>{t('voice.leave')}</span>
                    </button>
                </div>
            )}
        </div>
    )
}
