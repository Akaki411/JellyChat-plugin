import { useEffect, useState } from 'react'

const hasActiveVideo = () => Boolean(document.querySelector('video.htmlvideoplayer'))

export const useVideoPlayback = () =>
{
    const [playing, setPlaying] = useState(hasActiveVideo)

    useEffect(() =>
    {
        if (!document.body) return undefined

        const update = () => setPlaying(hasActiveVideo())
        update()

        const observer = new MutationObserver(update)
        observer.observe(document.body, { childList: true, subtree: true })

        return () => observer.disconnect()
    }, [])

    return playing
}
