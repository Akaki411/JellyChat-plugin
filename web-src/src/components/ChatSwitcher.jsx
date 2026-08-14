import {useEffect, useState} from 'react'
import { useSyncPlayPresence } from '../hooks/useSyncPlayPresence.js'
import { useChat } from '../hooks/useChat.js'
import { useVoice } from '../hooks/useVoice.js'
import { useVideoPlayback } from '../hooks/useVideoPlayback.js'
import { useMediaQuery } from '../hooks/useMediaQuery.js'
import { ChatLauncher } from './ChatLauncher.jsx'
import { FloatingChat } from '../chats/floating-chat/FloatingChat.jsx'
import { FixedChat } from '../chats/fixed-chat/FixedChat.jsx'

const chats = {
    floating: { label: 'Floating', component: FloatingChat },
    fixed: { label: 'Fixed', component: FixedChat }
}

export const ChatSwitcher = ({ forceShow = false }) =>
{
    const inGroup = useSyncPlayPresence(forceShow)
    const playingVideo = useVideoPlayback()
    const mobilePortrait = useMediaQuery('(max-width: 1024px) and (orientation: portrait)')
    const [variant, setVariant] = useState(localStorage.getItem('chat_variant') || "floating")
    const [collapsed, setCollapsed] = useState(localStorage.getItem('is_collapsed') === 'true')

    // On a phone in portrait the chat is only available while a video is playing.
    // In the library/menu it stays put away and can't be opened, otherwise the
    // full-width chat would cover the browsing UI.
    const locked = !forceShow && mobilePortrait && !playingVideo
    const chat = useChat({ mock: forceShow, hidden: collapsed || locked })
    const voice = useVoice({ enabled: inGroup })

    useEffect(() => {
        localStorage.setItem('is_collapsed', collapsed ? 'true' : 'false')
    }, [collapsed])

    useEffect(() => {
        localStorage.setItem('chat_variant', variant)
    }, [variant])

    if (!inGroup) return null
    if (locked) return null
    if (collapsed) return <ChatLauncher onExpand={() => setCollapsed(false)}/>

    const ActiveChat = chats[variant].component
    return (
        <ActiveChat
            chat={chat}
            voice={voice}
            variants={chats}
            currentVariant={variant}
            onSelectVariant={setVariant}
            onCollapse={() => setCollapsed(true)}
        />
    )
}
