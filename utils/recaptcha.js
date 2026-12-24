/**
 * Server-side Google reCAPTCHA v2 ("I'm not a robot") verifier
 */
export async function verifyRecaptchaToken(token, remoteIp = '') {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  // If secret is not configured on this server, allow gracefully
  if (!secret) {
    return { success: true, skipped: true };
  }

  if (!token || !String(token).trim()) {
    return {
      success: false,
      error: 'Please complete the "I\'m not a robot" reCAPTCHA verification.'
    };
  }

  try {
    const params = new URLSearchParams({
      secret,
      response: String(token).trim()
    });
    if (remoteIp) params.append('remoteip', remoteIp);

    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await res.json();
    if (!data.success) {
      return {
        success: false,
        error: 'reCAPTCHA verification failed. Please check "I\'m not a robot" again.'
      };
    }

    return { success: true };
  } catch (err) {
    console.error('reCAPTCHA verification network error:', err.message);
    return {
      success: false,
      error: 'Unable to verify reCAPTCHA right now. Please try again.'
    };
  }
}
