/**
 * Server-side Cloudflare Turnstile human verification
 */
export async function verifyTurnstileToken(token, remoteIp = '') {
  const secret = String(process.env.TURNSTILE_SECRET_KEY || '').trim();
  // If secret is not configured on this server, allow gracefully
  if (!secret) {
    return { success: true, skipped: true };
  }

  if (!token || !String(token).trim()) {
    return {
      success: false,
      error: 'Please complete the human verification challenge before signing in.'
    };
  }

  try {
    const params = new URLSearchParams({
      secret,
      response: String(token).trim()
    });
    if (remoteIp) params.append('remoteip', remoteIp);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await res.json();
    if (!data.success) {
      return {
        success: false,
        error: 'Security verification failed or expired. Please verify again.'
      };
    }

    return { success: true };
  } catch (err) {
    console.error('Turnstile verification network error:', err.message);
    return {
      success: false,
      error: 'Unable to complete security verification right now. Please try again.'
    };
  }
}
