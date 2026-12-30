export const SITEKEY = 'f5561ba9-8f1e-40ca-9b8f-a4b8f95d6e1b';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Solves the hCaptcha Discord throws at user-token PATCH /users/@me.
 * Returns the extra headers to replay the request with, or null if no solver key.
 */
export async function solveCaptcha(captcha) {
  const key = process.env.TWOCAPTCHA_KEY;
  if (!key) return null;

  const sitekey = captcha?.captcha_sitekey || SITEKEY;
  const params = new URLSearchParams({
    key,
    method: 'hcaptcha',
    sitekey,
    pageurl: 'https://discord.com/channels/@me',
    json: '1'
  });
  if (captcha?.captcha_rqdata) params.set('data', captcha.captcha_rqdata);

  const submit = await fetch(`https://2captcha.com/in.php?${params}`).then(r => r.json()).catch(() => null);
  if (!submit || submit.status !== 1) return null;
  const taskId = submit.request;

  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const poll = await fetch(
      `https://2captcha.com/res.php?key=${key}&action=get&id=${taskId}&json=1`
    ).then(r => r.json()).catch(() => null);
    if (poll?.status === 1) {
      const headers = {
        'X-Captcha-Key': poll.request,
        'X-Captcha-Sitekey': sitekey,
        'X-Captcha-Service': 'hcaptcha'
      };
      if (captcha?.captcha_rqtoken) headers['X-Captcha-Rqtoken'] = captcha.captcha_rqtoken;
      if (captcha?.captcha_session_id) headers['X-Captcha-Session-Id'] = captcha.captcha_session_id;
      return headers;
    }
    if (poll?.request && poll.request !== 'CAPCHA_NOT_READY') return null;
  }
  return null;
}