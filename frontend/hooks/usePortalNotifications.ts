'use client';

/**
 * usePortalNotifications
 *
 * Live push for portal-only events (currently: new InAppMessage) over the
 * same per-user WebSocket group the admin chat feature already uses
 * (ws/chat/, group `user_<id>`) — see backend apps.communication.realtime
 * and ChatConsumer.portal_notification. Routed through a distinct
 * `portal_notification` event type so it never collides with a real
 * Conversation message if ChatWindow is ever mounted for the same account.
 *
 * Callers should treat this as a push layer on top of a regular fetch-on-mount, not the only way data arrives.
 */

import { useEffect, useRef } from 'react';
import { keepLive } from '@/lib/live-connection';

export interface PortalMessageNotification {
  kind: 'message';
  id: number;
  subject: string;
  sender_id: number;
  created_at: string;
}

/** The other person has read what this user wrote. */
export interface PortalReadNotification { kind: 'message_read'; reader_id: number; read_at: string }

/**
 * A library event (backend apps/library/services/notifications.py). `id` is the
 * CommunicationNotification row id, so a page can refetch and find it in the bell list.
 */
export interface PortalLibraryNotification {
  kind: 'library';
  event: 'hold_ready' | 'overdue_reminder' | 'replacement_fee' | 'unscanned_flag' | 'request_reviewed';
  id: number;
  title: string;
  body: string;
  link_url: string;
  created_at: string;
}

export type PortalNotification = PortalMessageNotification | PortalReadNotification | PortalLibraryNotification;

export function isLibraryNotification(n: PortalNotification): n is PortalLibraryNotification {
  return n.kind === 'library';
}

export function usePortalNotifications(onNotification: (n: PortalNotification) => void) {
  const handlerRef = useRef(onNotification);
  handlerRef.current = onNotification;

  useEffect(() => keepLive('/ws/chat/', (data) => {
    const payload = data as { type?: string; notification?: PortalNotification } | null;
    if (payload?.type === 'portal_notification' && payload.notification) handlerRef.current(payload.notification);
  }), []);
}
