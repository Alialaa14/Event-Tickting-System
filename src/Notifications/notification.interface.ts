export type NotificationReason = 'cancellation' | 'creation' | 'expiration';

export interface Notification {
  notify(
    eventId: string,
    reason: NotificationReason,
    bookingId?: string,
  ): Promise<void>;
}

export const NOTIFICATION = Symbol('NOTIFICATION');
