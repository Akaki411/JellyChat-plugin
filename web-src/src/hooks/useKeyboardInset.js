import { useEffect } from 'react'

export const useKeyboardInset = () =>
{
    useEffect(() =>
    {
        const meta = document.querySelector('meta[name="viewport"]')
        if (!meta) return undefined

        const original = meta.getAttribute('content') || ''
        if (/interactive-widget/i.test(original)) return undefined

        meta.setAttribute('content', original ? `${original}, interactive-widget=resizes-content` : 'interactive-widget=resizes-content')
        return () => meta.setAttribute('content', original)
    }, [])
}
