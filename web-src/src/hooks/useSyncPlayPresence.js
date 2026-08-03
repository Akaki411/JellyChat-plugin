import { useEffect, useRef, useState } from 'react';
import { logDebug } from '../lib/api.js';
import { isCurrentUserInSyncPlayGroup } from '../lib/presence.js';
import { subscribeSyncPlayPresence } from '../lib/syncplay-events.js';

const CONFIRM_LEAVE_DELAY_MS = 3000;

const delay = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms))

export const useSyncPlayPresence = (forceShow = false) =>
{
    const [inGroup, setInGroup] = useState(forceShow)
    const inGroupRef = useRef(forceShow)
    inGroupRef.current = inGroup
    const reconcileInProgress = useRef(false)

    useEffect(() =>
    {
        if (forceShow)
        {
            setInGroup(true)
            return undefined
        }

        let cancelled = false

        const apply = (value) =>
        {
            if (cancelled) return
            inGroupRef.current = value
            setInGroup(value)
        }

        const reconcile = async () =>
        {
            if (reconcileInProgress.current) return

            reconcileInProgress.current = true
            try
            {
                let result = await isCurrentUserInSyncPlayGroup()
                if (cancelled) return

                if (!result && inGroupRef.current)
                {
                    await delay(CONFIRM_LEAVE_DELAY_MS)
                    if (cancelled) return
                    result = await isCurrentUserInSyncPlayGroup()
                    if (cancelled) return
                }

                apply(Boolean(result))
            }
            catch (err)
            {
                logDebug('Failed to reconcile SyncPlay state', err)
            }
            finally
            {
                reconcileInProgress.current = false
            }
        }

        const reconcileOnVisible = () =>
        {
            if (!document.hidden) reconcile()
        }

        reconcile()

        const unsubscribe = subscribeSyncPlayPresence({
            onIn: () => apply(true),
            onOut: () => apply(false),
            onReconnect: reconcile
        })

        window.addEventListener('focus', reconcile)
        document.addEventListener('visibilitychange', reconcileOnVisible)

        return () =>
        {
            cancelled = true
            unsubscribe()
            window.removeEventListener('focus', reconcile)
            document.removeEventListener('visibilitychange', reconcileOnVisible)
        }
    }, [forceShow])

    return inGroup
}
