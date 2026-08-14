import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconHeadphones, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { SignalMeter, SpeakingDot } from './SignalMeter.jsx'
import { getNickColor } from '../../lib/colors.js'
import './voice.css'

// Header control that opens a panel of every other voice participant, with per-user volume
// (0–200%), mute, and a live speaking indicator.
export const VoiceMixer = ({ voice }) =>
{
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)

    if (!voice || !voice.available || !voice.joined) return null

    const { participants, setUserVolume, setUserMuted, subscribeLevels } = voice

    return (
        <div className="jc-mixer">
            <button
                type="button"
                className="jc-mixer__btn"
                onClick={() => setOpen((prev) => !prev)}
                title={t('voice.participants')}
                aria-label={t('voice.participants')}
            >
                <IconHeadphones size={18} />
                {participants.length > 0 && <span className="jc-mixer__count">{participants.length}</span>}
            </button>

            {open && (
                <div className="jc-pop jc-mixer__pop">
                    <div className="jc-pop__title">{t('voice.participants')}</div>
                    {participants.length === 0 && <div className="jc-mixer__empty">{t('voice.nobody')}</div>}
                    {participants.map((participant) => (
                        <MixerRow
                            key={participant.peerId}
                            participant={participant}
                            subscribeLevels={subscribeLevels}
                            setUserVolume={setUserVolume}
                            setUserMuted={setUserMuted}
                            label={t('voice.userVolume')}
                        />
                    ))}
                </div>
            )}
        </div>
    )
}

const MixerRow = ({ participant, subscribeLevels, setUserVolume, setUserMuted, label }) =>
{
    const [volume, setVolume] = useState(participant.volume)
    const [muted, setMuted] = useState(participant.muted)

    const toggleMute = () =>
    {
        const next = !muted
        setMuted(next)
        setUserMuted(participant.slot, next)
    }

    const onVolume = (event) =>
    {
        const value = parseFloat(event.target.value)
        setVolume(value)
        setUserVolume(participant.slot, value)
    }

    return (
        <div className="jc-mixer__row">
            <div className="jc-mixer__head">
                <SpeakingDot subscribeLevels={subscribeLevels} slot={participant.slot} />
                <span className="jc-mixer__name" style={{ color: getNickColor(participant.userName) }}>
                    {participant.userName}
                </span>
                <button
                    type="button"
                    className="jc-mixer__mute"
                    onClick={toggleMute}
                    aria-label={label}
                >
                    {muted ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
                </button>
            </div>
            <div className="jc-vol">
                <SignalMeter subscribeLevels={subscribeLevels} slot={participant.slot} />
                <input
                    type="range"
                    min="0"
                    max="2"
                    step="0.05"
                    value={volume}
                    disabled={muted}
                    onChange={onVolume}
                    aria-label={label}
                />
            </div>
        </div>
    )
}
