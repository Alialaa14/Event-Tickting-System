function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

export function renderNotificationHtml(
  eventId: string,
  eventTitle: string,
  phaseText: string,
  recipientName?: string | null,
): string {
  const greeting = recipientName
    ? `Hello ${escapeHtml(recipientName)},`
    : 'Hello,';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Event notification</title>
  </head>
  <body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,sans-serif;color:#202124">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#fff;border-radius:8px">
      <tr><td style="padding:32px">
        <p>${greeting}</p>
        <h1 style="font-size:22px">${escapeHtml(eventTitle)}</h1>
        <p>${escapeHtml(phaseText)}</p>
        <p style="color:#5f6368">Event ID: ${escapeHtml(eventId)}</p>
      </td></tr>
    </table>
  </body>
</html>`;
}
