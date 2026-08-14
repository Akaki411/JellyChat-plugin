import { useEffect, useRef } from 'react'

// A live audio-level bar driven directly from the engine's level stream, updating the DOM
// without React re-renders. slot < 0 shows the local mic; otherwise a remote slot.
export const SignalMeter = ({ subscribeLevels, slot = -1, className = '' }) =>
{
    const fillRef = useRef(null)

    useEffect(() =>
    {
        if (!subscribeLevels) return undefined
        return subscribeLevels((data) =>
        {
            const level = slot < 0 ? data.self : (data.levels[slot] || 0)
            if (fillRef.current)
            {
                fillRef.current.style.transform = `scaleX(${Math.min(1, level * 1.8)})`
            }
        })
    }, [subscribeLevels, slot])

    return (
        <div className={`jc-meter ${className}`.trim()}>
            <div className="jc-meter__fill" ref={fillRef} />
        </div>
    )
}

// A small dot that lights up while the given channel is transmitting speech.
export const SpeakingDot = ({ subscribeLevels, slot = -1 }) =>
{
    const dotRef = useRef(null)

    useEffect(() =>
    {
        if (!subscribeLevels) return undefined
        return subscribeLevels((data) =>
        {
            const speaking = slot < 0 ? data.selfSpeaking : Boolean(data.speaking[slot])
            if (dotRef.current) dotRef.current.classList.toggle('jc-dot--on', speaking)
        })
    }, [subscribeLevels, slot])

    return <span className="jc-dot" ref={dotRef} aria-hidden="true" />
}
