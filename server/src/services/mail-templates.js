/**
 * Account emails in English and Turkish: welcome, confirm your email (also the reminder),
 * password reset, password changed, and admin alerts. Each returns { subject, text, html }.
 * "AlumniSphere" is replaced with this school's name when the email is sent (branding.service).
 */

const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const norm = (lang) => (lang === 'tr' ? 'tr' : 'en');

/** One look for every account email. Body paragraphs are already-escaped HTML. */
function layout({ lang, kicker, title, paragraphs = [], button, note, footer }) {
  const body = paragraphs.map((p) => `<p style="margin: 0 0 16px; line-height: 1.6; color: #374151;">${p}</p>`).join('\n');
  const btn = button
    ? `<p style="margin: 4px 0 20px;"><a href="${esc(button.url)}" style="display: inline-block; padding: 11px 20px; background: #245442; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 8px;">${esc(button.label)}</a></p>`
    : '';
  return `
    <div lang="${norm(lang)}" style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; color: #111827;">
      <p style="margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; font-weight: 600;">AlumniSphere${kicker ? ' &middot; ' + esc(kicker) : ''}</p>
      <h2 style="margin: 0 0 14px; font-size: 22px; font-weight: 600;">${esc(title)}</h2>
      ${body}
      ${btn}
      ${note ? `<p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">${note}</p>` : ''}
      ${footer ? `<p style="margin: 12px 0 0; font-size: 12px; color: #9ca3af;">${footer}</p>` : ''}
    </div>`;
}

const firstName = (user, lang) => String((user && user.name) || '').trim() || (lang === 'tr' ? 'Merhaba' : 'there');

function welcome(user, { loginUrl, lang }) {
  lang = norm(lang);
  const name = firstName(user, lang);
  if (lang === 'tr') {
    return {
      subject: `AlumniSphere'e hoş geldin, ${name}!`,
      text: [`Merhaba ${name},`, '', 'AlumniSphere hesabın açıldı.', '', `Giriş yap: ${loginUrl}`, '', 'Mezuniyetten sonra da süren bağlar.'].join('\n'),
      html: layout({
        lang, kicker: 'Hoş geldin', title: `Hoş geldin, ${name}!`,
        paragraphs: ['Mezun ve öğrenci ağındaki hesabın açıldı. Profilini tamamlayarak sınıf arkadaşlarının seni bulmasını kolaylaştırabilirsin.'],
        button: { url: loginUrl, label: "AlumniSphere'i aç →" },
        footer: 'Mezuniyetten sonra da süren bağlar.'
      })
    };
  }
  return {
    subject: `Welcome to AlumniSphere, ${name}!`,
    text: [`Hello ${name},`, '', 'Your AlumniSphere account is now active.', '', `Sign in: ${loginUrl}`, '', 'Connections that outlast graduation.'].join('\n'),
    html: layout({
      lang, kicker: 'Welcome', title: `Welcome, ${name}!`,
      paragraphs: ['Your alumni &amp; student network account is now active. Completing your profile helps classmates find you.'],
      button: { url: loginUrl, label: 'Open AlumniSphere →' },
      footer: 'Connections that outlast graduation.'
    })
  };
}

/** Confirm-your-email. welcome: sent at sign-up. reminder: sent again by an admin later. */
function verify(user, { verifyUrl, expiresInHours = 48, welcome: isWelcome = false, reminder = false, lang }) {
  lang = norm(lang);
  const name = firstName(user, lang);
  if (lang === 'tr') {
    const intro = isWelcome
      ? "AlumniSphere'e hoş geldin! Profilinin gerçek olduğunu sınıf arkadaşların ve öğrencilerin bilsin diye lütfen e-posta adresini onayla."
      : reminder
        ? 'E-posta adresin henüz onaylanmadı. Hesabının tüm özelliklerini kullanabilmen için lütfen aşağıdaki bağlantıyla onayla.'
        : 'Profilinin gerçek olduğunu sınıf arkadaşların ve öğrencilerin bilsin diye lütfen e-posta adresini onayla.';
    return {
      subject: isWelcome ? "AlumniSphere'e hoş geldin — e-postanı onayla" : reminder ? 'Hatırlatma: AlumniSphere e-postanı onayla' : 'AlumniSphere e-postanı onayla',
      text: [`Merhaba ${name},`, '', intro, '', `E-postanı onayla (bağlantı ${expiresInHours} saat geçerli):`, verifyUrl, '', 'AlumniSphere hesabı açmadıysan bu e-postayı yok sayabilirsin.'].join('\n'),
      html: layout({
        lang, title: 'E-postanı onayla',
        paragraphs: [`Merhaba ${esc(name)}, ${esc(intro.charAt(0).toLocaleLowerCase('tr') + intro.slice(1))}`],
        button: { url: verifyUrl, label: 'E-postayı onayla' },
        note: `Bağlantı ${expiresInHours} saat geçerlidir.`,
        footer: 'AlumniSphere hesabı açmadıysan bu e-postayı yok sayabilirsin.'
      })
    };
  }
  const intro = isWelcome
    ? 'Welcome to AlumniSphere! Please confirm this is your email address so classmates and students know your profile is genuine.'
    : reminder
      ? "Your email address isn't confirmed yet. Please confirm it with the link below to use everything your account offers."
      : 'Please confirm this is your email address so classmates and students know your profile is genuine.';
  return {
    subject: isWelcome ? 'Welcome to AlumniSphere — confirm your email' : reminder ? 'Reminder: confirm your AlumniSphere email' : 'Confirm your AlumniSphere email',
    text: [`Hello ${name},`, '', intro, '', `Confirm your email (link valid for ${expiresInHours} hours):`, verifyUrl, '', "If you didn't create an AlumniSphere account, you can ignore this email."].join('\n'),
    html: layout({
      lang, title: 'Confirm your email',
      paragraphs: [`Hello ${esc(name)}, ${esc(intro.charAt(0).toLowerCase() + intro.slice(1))}`],
      button: { url: verifyUrl, label: 'Confirm email' },
      note: `The link is valid for ${expiresInHours} hours.`,
      footer: "If you didn't create an AlumniSphere account, you can ignore this email."
    })
  };
}

function reset(user, { resetUrl, token, expiresInMinutes = 15, lang }) {
  lang = norm(lang);
  const name = firstName(user, lang);
  const tokenBox = `<span style="font-family: monospace; font-size: 12px; word-break: break-all;">${esc(token)}</span>`;
  if (lang === 'tr') {
    return {
      subject: 'AlumniSphere şifreni sıfırla',
      text: [`Merhaba ${name},`, '', 'AlumniSphere şifreni sıfırlamak için bir istek aldık.', `Yeni şifre belirlemek için ${expiresInMinutes} dakika içinde bu bağlantıyı aç:`, resetUrl, '', `Ya da bu kodu elle yapıştır: ${token}`, '', 'Bu isteği sen yapmadıysan bu e-postayı yok sayabilirsin.'].join('\n'),
      html: layout({
        lang, kicker: 'Şifre sıfırlama', title: 'Şifreni sıfırla',
        paragraphs: [`Merhaba ${esc(name)}, AlumniSphere hesabının şifresini sıfırlamak için bir istek aldık.`],
        button: { url: resetUrl, label: 'Şifreyi sıfırla →' },
        note: `Bağlantı ve kod <strong>${expiresInMinutes} dakika</strong> geçerlidir. Kod: ${tokenBox}`,
        footer: 'Bu isteği sen yapmadıysan bu e-postayı yok sayabilirsin; şifren değişmez.'
      })
    };
  }
  return {
    subject: 'Reset your AlumniSphere password',
    text: [`Hello ${name},`, '', 'We received a request to reset your AlumniSphere password.', `Open the link below within ${expiresInMinutes} minutes to set a new password:`, resetUrl, '', `Or paste this reset token manually: ${token}`, '', 'If you did not request a password reset, you can safely ignore this email.'].join('\n'),
    html: layout({
      lang, kicker: 'Password reset', title: 'Reset your password',
      paragraphs: [`Hello ${esc(name)}, we received a request to reset the password for your AlumniSphere account.`],
      button: { url: resetUrl, label: 'Reset password →' },
      note: `This link and token expire in <strong>${expiresInMinutes} minutes</strong>. Token: ${tokenBox}`,
      footer: 'If you did not request this, you can ignore this email; your password stays the same.'
    })
  };
}

function passwordChanged(user, { loginUrl, lang }) {
  lang = norm(lang);
  const name = firstName(user, lang);
  if (lang === 'tr') {
    return {
      subject: 'AlumniSphere şifren değiştirildi',
      text: [`Merhaba ${name},`, '', 'AlumniSphere hesabının şifresi değiştirildi. Tüm cihazlarda oturumun kapatıldı.', `Giriş yap: ${loginUrl}`, '', 'Bu değişikliği sen yapmadıysan hemen yöneticinle iletişime geç.'].join('\n'),
      html: layout({
        lang, kicker: 'Güvenlik bildirimi', title: 'Şifren değiştirildi',
        paragraphs: [`Merhaba ${esc(name)}, AlumniSphere şifren değiştirildi ve tüm cihazlarda oturumun kapatıldı.`],
        button: { url: loginUrl, label: 'Giriş yap →' },
        footer: 'Bu değişikliği sen yapmadıysan hemen okul yöneticinle iletişime geç.'
      })
    };
  }
  return {
    subject: 'Your AlumniSphere password has been changed',
    text: [`Hello ${name},`, '', 'Your AlumniSphere password was changed and you were signed out on every device.', `Sign in: ${loginUrl}`, '', 'If you did not make this change, contact your administrator immediately.'].join('\n'),
    html: layout({
      lang, kicker: 'Security notice', title: 'Your password was changed',
      paragraphs: [`Hello ${esc(name)}, your AlumniSphere password was changed and you were signed out on every device.`],
      button: { url: loginUrl, label: 'Sign in →' },
      footer: 'If you did not make this change, contact your university administrator immediately.'
    })
  };
}

function newDevice(user, { device, when, ip, notMeUrl, securityUrl, lang }) {
  lang = norm(lang);
  const name = firstName(user, lang);
  const detail = `${esc(device)}<br>${esc(when)}<br>${lang === 'tr' ? 'Ağ adresi' : 'Network address'}: ${esc(ip)}`;
  if (lang === 'tr') {
    return {
      subject: 'AlumniSphere hesabına yeni bir cihazdan giriş yapıldı',
      text: [`Merhaba ${name},`, '', 'Hesabına daha önce kullanmadığın bir cihazdan giriş yapıldı:', `${device} — ${when} — ağ adresi ${ip}`, '', 'Bu sen değilsen, bu bağlantıyla tüm cihazlardan çıkış yap ve şifreni değiştir:', notMeUrl, '', 'Sendin ise bir şey yapmana gerek yok.'].join('\n'),
      html: layout({
        lang, kicker: 'Güvenlik bildirimi', title: 'Yeni bir cihazdan giriş',
        paragraphs: [`Merhaba ${esc(name)}, hesabına daha önce kullanmadığın bir cihazdan giriş yapıldı:`, `<span style="display:block;padding:12px 14px;background:#f6f7f8;border-radius:8px;color:#111827">${detail}</span>`, '<strong>Bu sen değilsen</strong> aşağıdaki butona bas: tüm cihazlardan çıkış yapılır, sonra yeni bir şifre belirlersin.'],
        button: { url: notMeUrl, label: 'Ben değildim, hesabımı koru' },
        note: `Sendin ise bir şey yapmana gerek yok. Oturumlarını <a href="${esc(securityUrl)}" style="color:#245442">güvenlik ayarlarından</a> görebilirsin.`,
        footer: 'Bu e-posta yalnızca yeni bir cihaz kullanıldığında gönderilir.'
      })
    };
  }
  return {
    subject: 'New sign-in to your AlumniSphere account',
    text: [`Hello ${name},`, '', 'Your account was signed in to from a device you have not used before:', `${device} — ${when} — network address ${ip}`, '', "If this wasn't you, use this link to sign out everywhere and change your password:", notMeUrl, '', 'If it was you, there is nothing to do.'].join('\n'),
    html: layout({
      lang, kicker: 'Security notice', title: 'New sign-in from another device',
      paragraphs: [`Hello ${esc(name)}, your account was signed in to from a device you have not used before:`, `<span style="display:block;padding:12px 14px;background:#f6f7f8;border-radius:8px;color:#111827">${detail}</span>`, "<strong>If this wasn't you</strong>, press the button below: you are signed out everywhere, then you set a new password."],
      button: { url: notMeUrl, label: "It wasn't me — secure my account" },
      note: `If it was you, there is nothing to do. You can see where you are signed in under <a href="${esc(securityUrl)}" style="color:#245442">security settings</a>.`,
      footer: 'This email is only sent when a new device is used.'
    })
  };
}

/**
 * Alert for admins. lines: [{ en, tr }] plain-text sentences.
 * @param {{ kind: string, title: {en,tr}, lines: Array<{en,tr}>, url: string, lang: string }} a
 */
function adminAlert({ title, lines = [], url, lang }) {
  lang = norm(lang);
  const pick = (v) => (v && typeof v === 'object' ? (v[lang] || v.en) : String(v || ''));
  const t = pick(title);
  const body = lines.map(pick);
  const buttonLabel = lang === 'tr' ? 'Yönetim panelini aç →' : 'Open the admin panel →';
  const footer = lang === 'tr'
    ? 'Bu uyarılar Yönetim → Sistem → Uyarı e-postaları bölümünden kapatılabilir.'
    : 'These alerts can be turned off in Admin → System → Alert emails.';
  return {
    subject: `[AlumniSphere] ${t}`,
    text: [t, '', ...body, '', url, '', footer].join('\n'),
    html: layout({
      lang, kicker: lang === 'tr' ? 'Yönetici uyarısı' : 'Admin alert', title: t,
      paragraphs: body.map(esc), button: { url, label: buttonLabel }, footer
    })
  };
}

module.exports = { welcome, verify, reset, passwordChanged, newDevice, adminAlert, layout, esc };
