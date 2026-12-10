/*
 * Lightweight interface translation (English source → Turkish).
 *
 * The pages are written in English. When the visitor picks Türkçe, this script
 * translates text nodes and a few attributes whose trimmed text exactly matches
 * an entry below, and keeps doing so for content rendered later (MutationObserver).
 * User-written content (names, bios, messages) is never in the dictionary, so it
 * is left alone. Load it in <head> so <html lang> is set before dates are formatted.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'alumni_lang';
  var lang = 'en';
  try { lang = global.localStorage.getItem(STORAGE_KEY) === 'tr' ? 'tr' : 'en'; } catch (e) { /* storage blocked */ }

  var TR = {
    // ---- Navigation, chrome, account ----
    'AlumniSphere home': 'AlumniSphere ana sayfa',
    'AlumniSphere Home': 'AlumniSphere ana sayfa',
    'Main navigation': 'Ana menü',
    'Primary navigation': 'Ana menü',
    'Footer': 'Alt bilgi',
    'Directory': 'Rehber',
    'directory': 'rehber',
    'Jobs': 'İş ilanları',
    'Mentors': 'Mentorlar',
    'Messages': 'Mesajlar',
    'Dashboard': 'Panel',
    'Admin dashboard': 'Yönetim paneli',
    'My profile': 'Profilim',
    'My Profile': 'Profilim',
    'Profile': 'Profil',
    'Email': 'E-posta',
    'Log in': 'Giriş yap',
    'Login': 'Giriş',
    'Sign In': 'Giriş yap',
    'Sign up': 'Kayıt ol',
    'Register': 'Kayıt ol',
    'Log out': 'Çıkış yap',
    'Logout': 'Çıkış yap',
    'Account': 'Hesap',
    'Admin': 'Yönetici',
    'Alumni': 'Mezun',
    'Student': 'Öğrenci',
    'STUDENT': 'ÖĞRENCİ',
    'Mentor': 'Mentor',
    'Switch theme': 'Temayı değiştir',
    'Switch between light and dark theme': 'Açık ve koyu tema arasında geçiş yap',
    'Toggle Dark / Light Mode': 'Koyu / açık tema',
    'Toggle theme': 'Temayı değiştir',
    'Dark': 'Koyu',
    'Light': 'Açık',
    'Close': 'Kapat',
    'Cancel': 'Vazgeç',
    'Remove': 'Kaldır',
    'Delete': 'Sil',
    'Refresh': 'Yenile',
    'Loading…': 'Yükleniyor…',
    'Optional': 'İsteğe bağlı',
    '(optional)': '(isteğe bağlı)',
    'None': 'Yok',
    'All': 'Tümü',
    'Other': 'Diğer',
    'Details': 'Ayrıntılar',
    'About': 'Hakkında',
    'Contact': 'İletişim',
    'Questions?': 'Sorunuz mu var?',
    'Message': 'Mesaj',
    'Send': 'Gönder',
    'Sending…': 'Gönderiliyor…',
    'Submitting…': 'Gönderiliyor…',
    'Uploading…': 'Yükleniyor…',
    'Save changes': 'Değişiklikleri kaydet',
    'Copy link': 'Bağlantıyı kopyala',
    'Link copied': 'Bağlantı kopyalandı',
    'Something went wrong': 'Bir şeyler ters gitti',
    'Something went wrong.': 'Bir şeyler ters gitti.',
    'Please try again in a moment.': 'Lütfen birazdan tekrar deneyin.',
    'Please refresh the page in a moment.': 'Lütfen birazdan sayfayı yenileyin.',
    'Unexpected error.': 'Beklenmeyen bir hata oluştu.',
    'Update failed.': 'Güncelleme başarısız oldu.',
    '· Connections that outlast graduation.': '· Mezuniyetten sonra da süren bağlar.',
    'The alumni network for our graduates and students.': 'Mezunlarımız ve öğrencilerimiz için mezun ağı.',
    'Users': 'Kullanıcılar',
    'Announcements': 'Duyurular',
    'No announcements.': 'Duyuru yok.',
    'Insights': 'Öne çıkanlar',
    'Your data': 'Verilerin',
    'Under KVKK you can get a copy of your data or delete your account at any time.': 'KVKK kapsamında verilerinin bir kopyasını alabilir veya hesabını istediğin zaman silebilirsin.',
    'Download my data': 'Verilerimi indir',
    'Your account, profile, job posts, applications, messages and notifications as a JSON file.': 'Hesabın, profilin, ilanların, başvuruların, mesajların ve bildirimlerin JSON dosyası olarak.',
    'Download': 'İndir',
    'Delete account': 'Hesabı sil',
    'Permanently removes your account, directory profile and photo, job posts and their applications, your applications, conversations and notifications. This cannot be undone.': 'Hesabını, rehber profilini ve fotoğrafını, ilanlarını ve onlara gelen başvuruları, başvurularını, konuşmalarını ve bildirimlerini kalıcı olarak siler. Bu işlem geri alınamaz.',
    'Enter your password to confirm': 'Onaylamak için şifreni gir',
    'Signed up with Google? Type your email address instead.': 'Google ile mi kaydoldun? Bunun yerine e-posta adresini yaz.',
    'Delete my account': 'Hesabımı sil',
    'Delete your account permanently? This cannot be undone.': 'Hesabın kalıcı olarak silinsin mi? Bu işlem geri alınamaz.',
    'Could not prepare your data.': 'Verilerin hazırlanamadı.',
    'Could not delete your account.': 'Hesabın silinemedi.',
    'That password is not correct.': 'Şifre doğru değil.',
    'Type your email address to confirm.': 'Onaylamak için e-posta adresini yaz.',
    'You are the only administrator. Make someone else an admin before deleting your account.': 'Tek yönetici sensin. Hesabını silmeden önce başka birini yönetici yap.',
    'Your account has been deleted.': 'Hesabın silindi.',
    'Thank you for being part of AlumniSphere.': 'AlumniSphere\'in bir parçası olduğun için teşekkürler.',
    'Notifications': 'Bildirimler',
    'Mark all as read': 'Tümünü okundu say',
    'You\'re all caught up.': 'Yeni bildirimin yok.',
    'Could not load notifications.': 'Bildirimler yüklenemedi.',
    'You have a new notification.': 'Yeni bir bildirimin var.',
    'Confirm your email address.': 'E-posta adresini doğrula.',
    'We sent a link to': 'Bağlantıyı şu adrese gönderdik:',
    'Resend link': 'Bağlantıyı yeniden gönder',
    'Link sent': 'Bağlantı gönderildi',
    'Could not send': 'Gönderilemedi',
    'Dismiss': 'Kapat',
    'Open link (dev)': 'Bağlantıyı aç (geliştirme)',
    'We just sent you a link. Please check your inbox, or try again in 15 minutes.': 'Az önce bir bağlantı gönderdik. Gelen kutunu kontrol et ya da 15 dakika sonra tekrar dene.',
    'The email could not be sent. Please try again later.': 'E-posta gönderilemedi. Lütfen daha sonra tekrar dene.',
    'Confirm your email — AlumniSphere': 'E-postanı doğrula — AlumniSphere',
    'Confirming your email…': 'E-postan doğrulanıyor…',
    'This only takes a moment.': 'Bu yalnızca birkaç saniye sürer.',
    'This link is incomplete': 'Bu bağlantı eksik',
    'Open the link from the email again, or send yourself a new one from the banner at the top of the page.': 'E-postadaki bağlantıyı yeniden aç ya da sayfanın üstündeki banttan yeni bir bağlantı gönder.',
    'This link has expired': 'Bu bağlantının süresi dolmuş',
    'Confirmation links are valid for 48 hours. Log in and use “Resend link” to get a new one.': 'Doğrulama bağlantıları 48 saat geçerlidir. Giriş yap ve yeni bir bağlantı için “Bağlantıyı yeniden gönder”e tıkla.',
    'Email confirmed': 'E-posta doğrulandı',
    'Thanks! Your profile now shows that your email address is verified.': 'Teşekkürler! Profilinde artık e-posta adresinin doğrulandığı görünüyor.',
    'Verified': 'Doğrulandı',
    'Email address confirmed': 'E-posta adresi doğrulandı',
    'Manage members, directory records, announcements and jobs.': 'Üyeleri, rehber kayıtlarını, duyuruları ve ilanları yönet.',
    'Alumni profiles': 'Mezun profilleri',
    'Recent changes': 'Son değişiklikler',
    'Changes you make in this session appear here.': 'Bu oturumda yaptığın değişiklikler burada görünür.',
    'Add a user': 'Kullanıcı ekle',
    'No admin access': 'Yönetici erişimi yok',
    'Table': 'Tablo',
    'Chart': 'Grafik',
    'New members': 'Yeni üyeler',
    'new members': 'yeni üye',
    'applications': 'başvuru',
    'alumni': 'mezun',
    'in the last 12 weeks': 'son 12 haftada',
    'Week of': 'Hafta',
    'Where things stand': 'Genel durum',
    'open jobs': 'açık ilan',
    'of decisions were offers': 'oranında olumlu karar',
    'no decisions yet': 'henüz karar yok',
    'Application status': 'Başvuru durumu',
    'Members by role': 'Role göre üyeler',
    'Students': 'Öğrenciler',
    'Admins': 'Yöneticiler',
    'Group': 'Grup',
    'Count': 'Sayı',
    'Share': 'Pay',
    'Alumni by department': 'Bölümlere göre mezunlar',
    'profiles': 'profil',
    'open to mentoring': 'mentorluğa açık',
    'Other departments': 'Diğer bölümler',
    'No data yet': 'Henüz veri yok',
    'News': 'Duyurular',
    'Announcements — AlumniSphere': 'Duyurular — AlumniSphere',
    'Announcement not found — AlumniSphere': 'Duyuru bulunamadı — AlumniSphere',
    'Events, career opportunities and notices for graduates and students.': 'Mezunlar ve öğrenciler için etkinlikler, kariyer fırsatları ve duyurular.',
    'Filter by category': 'Kategoriye göre filtrele',
    'Search announcements': 'Duyurularda ara',
    'Pinned': 'Sabitlendi',
    'Urgent': 'Acil',
    'Important': 'Önemli',
    '1 announcement': '1 duyuru',
    'No announcements yet': 'Henüz duyuru yok',
    'News about events and opportunities will appear here.': 'Etkinlik ve fırsatlarla ilgili haberler burada görünecek.',
    'Nothing matches': 'Eşleşen sonuç yok',
    'Try a different search or category.': 'Farklı bir arama ya da kategori dene.',
    'Clear filters': 'Filtreleri temizle',
    '← All announcements': '← Tüm duyurular',
    'This announcement isn\'t available': 'Bu duyuru mevcut değil',
    'See all announcements': 'Tüm duyuruları gör',
    'See all announcements →': 'Tüm duyuruları gör →',
    'More announcements': 'Diğer duyurular',

    // ---- Page titles ----
    'Alumni Portal — AlumniSphere': 'Mezun Paneli — AlumniSphere',
    'Alumni profile — AlumniSphere': 'Mezun profili — AlumniSphere',
    'Integrations & Alumni Map — AlumniSphere': 'Entegrasyonlar ve Mezun Haritası — AlumniSphere',
    'Job not found — AlumniSphere': 'İlan bulunamadı — AlumniSphere',
    'Job — AlumniSphere': 'İlan — AlumniSphere',
    'Login — AlumniSphere': 'Giriş — AlumniSphere',
    'Messages — AlumniSphere': 'Mesajlar — AlumniSphere',
    'My Profile — AlumniSphere': 'Profilim — AlumniSphere',
    'Page not found — AlumniSphere': 'Sayfa bulunamadı — AlumniSphere',
    'Profile not found — AlumniSphere': 'Profil bulunamadı — AlumniSphere',
    'Register — AlumniSphere': 'Kayıt — AlumniSphere',
    'Reset Password — AlumniSphere': 'Şifre Sıfırlama — AlumniSphere',
    'Student Portal — AlumniSphere': 'Öğrenci Paneli — AlumniSphere',

    // ---- Home: hero, stats, sections ----
    'Stay in touch with the people you studied with.': 'Birlikte okuduğun insanlarla bağını koru.',
    'Find classmates, ask alumni for career advice, and see jobs and internships shared by graduates.': 'Sınıf arkadaşlarını bul, mezunlardan kariyer tavsiyesi al, mezunların paylaştığı iş ve staj ilanlarını gör.',
    'Graduates, students are looking for you': 'Mezunlar, öğrenciler sizi arıyor',
    'Graduates can create a profile in a minute and offer advice to students from their department.': 'Mezunlar bir dakikada profil oluşturup kendi bölümlerinden öğrencilere tavsiye verebilir.',
    'Join as alumni': 'Mezun olarak katıl',
    'Browse jobs': 'İlanlara göz at',
    'Browse the directory': 'Rehbere göz at',
    'Go to directory': 'Rehbere git',
    'Network at a glance': 'Bir bakışta ağımız',
    'Alumni in the directory': 'Rehberdeki mezunlar',
    'Jobs posted': 'Yayınlanan ilanlar',
    'Employment rate': 'İstihdam oranı',
    'Alumni mentors': 'Mezun mentorlar',
    'Alumni directory': 'Mezun rehberi',
    'Alumni network': 'Mezun ağı',
    'Search by name, company, role or skill, and filter by department or graduation year.': 'İsim, şirket, pozisyon veya beceriye göre ara; bölüm ya da mezuniyet yılına göre filtrele.',
    'Search alumni': 'Mezun ara',
    'Clear search': 'Aramayı temizle',
    'All departments': 'Tüm bölümler',
    'All years': 'Tüm yıllar',
    'All types': 'Tüm türler',
    'All jobs': 'Tüm ilanlar',
    'All statuses': 'Tüm durumlar',
    'Open to mentoring': 'Mentorluğa açık',
    'Open to mentoring students': 'Öğrencilere mentorluk yapmaya açık',
    'Featured mentor': 'Öne çıkan mentor',
    'Graduates who volunteer to help students.': 'Öğrencilere gönüllü olarak yardım eden mezunlar.',
    'See all mentors': 'Tüm mentorları gör',
    'Find a mentor': 'Mentor bul',
    'Become a mentor': 'Mentor ol',
    'Offer mentoring': 'Mentorluk yap',
    'No mentors yet.': 'Henüz mentor yok.',
    'Mentors will appear here as graduates join. You can already browse jobs shared by alumni.': 'Mezunlar katıldıkça mentorlar burada görünecek. Şimdiden mezunların paylaştığı ilanlara göz atabilirsin.',
    'Jobs and internships': 'İş ve staj ilanları',
    'Openings posted by alumni and partner companies.': 'Mezunların ve partner şirketlerin paylaştığı ilanlar.',
    'Search jobs': 'İlan ara',
    'Post a job': 'İlan ver',
    'Post job': 'İlanı yayınla',
    'Post the first job': 'İlk ilanı sen ver',
    'Share a job or internship with the network.': 'Ağla bir iş ya da staj ilanı paylaş.',
    'Know of a role at your company? Share it with students — it takes a minute.': 'Şirketinde açık bir pozisyon mu var? Öğrencilerle paylaş — bir dakika sürer.',
    'Apply for a job': 'İlana başvur',
    'Apply to a job': 'İlana başvur',
    'Find an opening that fits you and apply in a couple of clicks.': 'Sana uygun bir ilan bul ve birkaç tıkla başvur.',
    'My applications': 'Başvurularım',
    'Jobs you\'ve applied to and where each application stands.': 'Başvurduğun ilanlar ve her başvurunun durumu.',
    'Search applications': 'Başvuru ara',
    'Applications': 'Başvurular',
    'Applications sent': 'Gönderilen başvurular',
    'Every application on the network. Update a status or remove spam.': 'Ağdaki tüm başvurular. Durumu güncelle veya spam kayıtları sil.',
    'Applications from students will appear here.': 'Öğrencilerden gelen başvurular burada görünecek.',
    'Find mentors and apply to jobs': 'Mentor bul ve ilanlara başvur',
    'Get listed, mentor and post jobs': 'Rehbere gir, mentorluk yap ve ilan ver',
    'I\'m a student': 'Öğrenciyim',
    'I\'m a graduate': 'Mezunum',
    'Career assistant': 'Kariyer asistanı',
    'Find the right mentor and get a quick read on any job post.': 'Doğru mentoru bul ve herhangi bir ilanı hızlıca özetle.',
    'Find Best Mentors': 'En uygun mentorları bul',
    'Suggest mentors': 'Mentor öner',
    'Tell us what you study and what you\'re aiming for; we\'ll suggest alumni who fit.': 'Ne okuduğunu ve hedefini anlat; sana uygun mezunları önerelim.',
    'Career goal': 'Kariyer hedefi',
    'The role or industry you want to work in': 'Çalışmak istediğin pozisyon veya sektör',
    'Skills and interests': 'Beceriler ve ilgi alanları',
    'Summarize a job post': 'Bir ilanı özetle',
    'Summarize & Tag Job': 'İlanı özetle ve etiketle',
    'Summarize': 'Özetle',
    'Pick a listed job or paste a description to get a short summary, level and key skills.': 'Kısa bir özet, seviye ve temel beceriler için listeden bir ilan seç ya da açıklamayı yapıştır.',
    'Listed job (optional)': 'Listedeki ilan (isteğe bağlı)',
    '— Custom Job Description —': '— Özel ilan açıklaması —',
    'Paste the job description': 'İlan açıklamasını yapıştır',
    'Your applications and mentor suggestions appear here once you log in.': 'Giriş yaptığında başvuruların ve mentor önerilerin burada görünür.',
    'Log in to get mentor suggestions, job summaries, and calendar and meeting links for alumni events.': 'Mentor önerileri, ilan özetleri ve mezun etkinlikleri için takvim ve toplantı bağlantıları almak üzere giriş yap.',
    'More tools for members': 'Üyeler için diğer araçlar',
    'Events and mentoring sessions': 'Etkinlikler ve mentorluk görüşmeleri',
    'Add alumni events to your calendar and set up online mentoring calls.': 'Mezun etkinliklerini takvimine ekle ve çevrim içi mentorluk görüşmeleri ayarla.',
    'Partner organizations': 'Partner kurumlar',
    'Mentor matching failed': 'Mentor eşleştirme başarısız oldu',
    'Summarization failed': 'Özetleme başarısız oldu',
    'Featured': 'Öne çıkan',
    'Career': 'Kariyer',
    'General': 'Genel',
    'Academic': 'Akademik',
    'Switch to English': 'Switch to English',

    // ---- Empty states ----
    'No alumni yet': 'Henüz mezun yok',
    'Be the first graduate here': 'Buradaki ilk mezun sen ol',
    'Your profile can be the first': 'İlk profil seninki olabilir',
    'The directory is just getting started. Create your profile so classmates and students can find you.': 'Rehber yeni başlıyor. Sınıf arkadaşların ve öğrencilerin seni bulabilsin diye profilini oluştur.',
    'Profiles will appear here as graduates join. Know a graduate? Send them the link to this site.': 'Mezunlar katıldıkça profiller burada görünecek. Bir mezun tanıyor musun? Ona bu sitenin bağlantısını gönder.',
    'No one matches your filters': 'Filtrelerine uyan kimse yok',
    'Try a different search or clear the filters.': 'Farklı bir arama yap ya da filtreleri temizle.',
    'Nothing matches the current filters.': 'Mevcut filtrelere uyan sonuç yok.',
    'No openings yet': 'Henüz ilan yok',
    'No open jobs right now': 'Şu anda açık ilan yok',
    'No jobs match your filters': 'Filtrelerine uyan ilan yok',
    'Graduates share jobs and internships here. Are you an alumnus? Sign up and post one.': 'Mezunlar burada iş ve staj ilanı paylaşıyor. Mezun musun? Kayıt ol ve bir ilan ver.',
    'Graduates share jobs and internships here. Check back soon — new posts appear right away.': 'Mezunlar burada iş ve staj ilanı paylaşıyor. Yakında tekrar bak — yeni ilanlar hemen görünür.',
    'No applications yet': 'Henüz başvuru yok',
    'No applications match': 'Eşleşen başvuru yok',
    'You haven\'t applied anywhere yet': 'Henüz hiçbir yere başvurmadın',
    'You haven\'t applied to any jobs yet.': 'Henüz hiçbir ilana başvurmadın.',
    'You haven\'t posted any jobs yet.': 'Henüz ilan vermedin.',
    'No skills listed yet.': 'Henüz beceri eklenmemiş.',

    // ---- Cards and job list ----
    'View profile': 'Profili gör',
    'View & apply': 'Gör ve başvur',
    'Applied · track': 'Başvuruldu · takip et',
    'Manage applicants': 'Başvuranları yönet',
    'Applied': 'Başvuruldu',
    'Apply': 'Başvur',
    'Posted by': 'İlanı veren',
    'Shared by': 'Paylaşan',
    'Posted today': 'Bugün yayınlandı',
    'Posted yesterday': 'Dün yayınlandı',
    'Closes today': 'Bugün kapanıyor',
    'Deadline passed': 'Son başvuru tarihi geçti',
    'Open': 'Açık',
    'Closed': 'Kapalı',
    'ACTIVE': 'AKTİF',
    'CLOSED': 'KAPALI',
    'Full-Time': 'Tam zamanlı',
    'Part-Time': 'Yarı zamanlı',
    'Internship': 'Staj',
    'Contract': 'Sözleşmeli',
    'Job no longer listed': 'İlan artık yayında değil',
    'Loading job…': 'İlan yükleniyor…',
    'Ask for advice': 'Tavsiye iste',
    'Send a message': 'Mesaj gönder',
    'Send message': 'Mesaj gönder',
    'Introduce yourself and say what you\'d like to ask.': 'Kendini tanıt ve ne sormak istediğini yaz.',
    'Introduce yourself and say why you are reaching out.': 'Kendini tanıt ve neden yazdığını belirt.',
    'They\'ll get your name and email so they can reply.': 'Sana yanıt verebilmesi için adın ve e-postan iletilecek.',
    'Message sent.': 'Mesaj gönderildi.',
    'The message could not be sent.': 'Mesaj gönderilemedi.',
    'Please write at least 10 characters.': 'Lütfen en az 10 karakter yaz.',
    'Log in to message': 'Mesaj göndermek için giriş yap',

    // ---- Application statuses ----
    'Pending': 'Beklemede',
    'Reviewing': 'İnceleniyor',
    'In review': 'İncelemede',
    'Shortlisted': 'Ön elemeyi geçti',
    'Accepted': 'Kabul edildi',
    'Rejected': 'Reddedildi',
    'Not selected': 'Seçilmedi',
    'Status': 'Durum',
    'Decision': 'Karar',
    'Review': 'İncele',
    'Shortlist': 'Ön listeye al',
    'Accept': 'Kabul et',
    'Reject': 'Reddet',
    'The poster is looking at applications.': 'İlan sahibi başvuruları inceliyor.',
    'Congratulations! The poster will be in touch.': 'Tebrikler! İlan sahibi seninle iletişime geçecek.',
    'Not this time — keep applying, new roles come up often.': 'Bu sefer olmadı — başvurmaya devam et, sık sık yeni ilanlar çıkıyor.',
    'New application': 'Yeni başvuru',

    // ---- Job detail page ----
    '← All jobs': '← Tüm ilanlar',
    'About the role': 'Pozisyon hakkında',
    'What they\'re looking for': 'Aranan nitelikler',
    'Requirements': 'Gereksinimler',
    'Interested?': 'İlgileniyor musun?',
    'Applying as': 'Başvuran',
    'Why are you a good fit?': 'Neden uygun bir adaysın?',
    'Why are you interested in this role?': 'Bu pozisyonla neden ilgileniyorsun?',
    'A few sentences about your experience and why this role interests you.': 'Deneyimin ve bu pozisyonun seni neden ilgilendirdiği hakkında birkaç cümle.',
    'CV / portfolio link': 'CV / portfolyo bağlantısı',
    'Resume or portfolio link': 'CV veya portfolyo bağlantısı',
    'The CV link should start with https://': 'CV bağlantısı https:// ile başlamalı',
    'Write at least a couple of sentences (20+ characters).': 'En az birkaç cümle yaz (20+ karakter).',
    'Submit application': 'Başvuruyu gönder',
    'Your details will be sent to the person who posted the job.': 'Bilgilerin ilanı veren kişiye iletilecek.',
    'Your application': 'Başvurun',
    'Your application was sent.': 'Başvurun gönderildi.',
    'Your application was submitted.': 'Başvurun alındı.',
    'You will hear back here and by email.': 'Yanıtı burada ve e-postayla alacaksın.',
    'Withdraw': 'Geri çek',
    'Withdraw application': 'Başvuruyu geri çek',
    'Withdraw this application?': 'Bu başvuru geri çekilsin mi?',
    'Withdraw your application? This cannot be undone.': 'Başvurun geri çekilsin mi? Bu işlem geri alınamaz.',
    'Application withdrawn.': 'Başvuru geri çekildi.',
    'Could not withdraw application.': 'Başvuru geri çekilemedi.',
    'Application failed.': 'Başvuru başarısız oldu.',
    'Sign in to apply. You can follow your application\'s progress here.': 'Başvurmak için giriş yap. Başvurunun durumunu buradan takip edebilirsin.',
    'Log in to apply': 'Başvurmak için giriş yap',
    'No longer accepting applications': 'Artık başvuru kabul edilmiyor',
    'This role has closed. Browse other openings shared by alumni.': 'Bu pozisyon kapandı. Mezunların paylaştığı diğer ilanlara göz at.',
    'See open jobs': 'Açık ilanları gör',
    'This job isn\'t available': 'Bu ilan mevcut değil',
    'Couldn\'t load this job': 'Bu ilan yüklenemedi',
    'It may have been removed, or the link is incomplete.': 'Kaldırılmış olabilir ya da bağlantı eksik.',
    'Applicants': 'Başvuranlar',
    'Applications for this job will show up here.': 'Bu ilana gelen başvurular burada görünecek.',
    'No one has applied yet. Share the link with students who might be a fit.': 'Henüz kimse başvurmadı. Bağlantıyı uygun olabilecek öğrencilerle paylaş.',
    'Changing a status emails the applicant.': 'Durum değiştiğinde başvurana e-posta gider.',
    'Read their note': 'Notunu oku',
    'Resume': 'CV',
    'No resume': 'CV yok',
    'Close job': 'İlanı kapat',
    'Reopen': 'Yeniden aç',
    'Close this job? Students will no longer be able to apply.': 'İlan kapatılsın mı? Öğrenciler artık başvuramayacak.',
    'Remove this application? This cannot be undone.': 'Bu başvuru silinsin mi? Bu işlem geri alınamaz.',
    'Application deadline': 'Son başvuru tarihi',
    'Salary': 'Maaş',
    'Location': 'Konum',
    'Company': 'Şirket',
    'Company name': 'Şirket adı',
    'Job title': 'Pozisyon',
    'Job': 'İlan',
    'Type': 'Tür',
    'Description': 'Açıklama',
    'Cover letter': 'Ön yazı',
    'Cover note': 'Ön yazı',
    'What the role involves and who should apply': 'Pozisyonun içeriği ve kimlerin başvurması gerektiği',
    'City or Remote': 'Şehir veya Uzaktan',
    'Separate with commas': 'Virgülle ayır',
    '(comma-separated)': '(virgülle ayrılmış)',
    'Could not post opportunity.': 'İlan yayınlanamadı.',
    'Choose an open job.': 'Açık bir ilan seç.',

    // ---- Person page ----
    '← Back to directory': '← Rehbere dön',
    'Back to Directory': 'Rehbere dön',
    'This is your profile': 'Bu senin profilin',
    'Edit profile': 'Profili düzenle',
    'This profile isn\'t available': 'Bu profil mevcut değil',
    'Couldn\'t load this profile': 'Bu profil yüklenemedi',
    'Skills': 'Beceriler',
    'Department': 'Bölüm',
    'Graduation year': 'Mezuniyet yılı',
    'GitHub portfolio': 'GitHub portfolyosu',
    'An alumnus': 'Bir mezun',
    'Graduated': 'Mezuniyet',
    'Role': 'Pozisyon',
    'Industry': 'Sektör',
    'Introduce yourself and say why you are reaching out. You can continue the conversation in Messages.': 'Kendini tanıt ve neden yazdığını belirt. Konuşmaya Mesajlar\'dan devam edebilirsin.',
    'Not listed': 'Belirtilmemiş',

    // ---- Messages ----
    'Conversations': 'Konuşmalar',
    'Select a conversation': 'Bir konuşma seç',
    'Pick someone on the left to read and reply.': 'Okumak ve yanıtlamak için soldan birini seç.',
    'Pick another conversation on the left.': 'Soldan başka bir konuşma seç.',
    'Back to conversations': 'Konuşmalara dön',
    'No conversations yet': 'Henüz konuşma yok',
    'Find a graduate in the directory and send them a message. Mentors are happy to give career advice.': 'Rehberden bir mezun bul ve ona mesaj gönder. Mentorlar kariyer tavsiyesi vermekten mutluluk duyar.',
    'When students message you from the directory, the conversation shows up here and you can reply right away.': 'Öğrenciler rehberden sana yazdığında konuşma burada görünür ve hemen yanıtlayabilirsin.',
    'Write a reply…': 'Bir yanıt yaz…',
    'Enter to send · Shift + Enter for a new line': 'Göndermek için Enter · Yeni satır için Shift + Enter',
    'Reply': 'Yanıtla',
    'Open conversation': 'Konuşmayı aç',
    'Conversation deleted': 'Konuşma silindi',
    'Conversation not found': 'Konuşma bulunamadı',
    'Could not load messages.': 'Mesajlar yüklenemedi.',
    'Wrote to you from the directory': 'Sana rehberden yazdı',
    'Answer messages from students': 'Öğrencilerden gelen mesajları yanıtla',
    'No messages yet. Students can reach you from the directory or your profile page.': 'Henüz mesaj yok. Öğrenciler sana rehberden veya profil sayfandan ulaşabilir.',
    'Topic': 'Konu',

    // ---- Alumni portal / student portal / profile ----
    'Alumni portal': 'Mezun paneli',
    'Student portal': 'Öğrenci paneli',
    'Keep your directory profile current and share openings with students.': 'Rehber profilini güncel tut ve ilanları öğrencilerle paylaş.',
    'Track your applications and find alumni who can help.': 'Başvurularını takip et ve sana yardım edebilecek mezunları bul.',
    'Your graduate profile': 'Mezun profilin',
    'Directory profile': 'Rehber profili',
    'Create your alumni profile': 'Mezun profilini oluştur',
    'Create your profile': 'Profilini oluştur',
    'Complete your profile': 'Profilini tamamla',
    'Review your profile': 'Profilini gözden geçir',
    'Keep it current so students know what you work on and how you can help.': 'Öğrenciler ne üzerinde çalıştığını ve nasıl yardım edebileceğini bilsin diye güncel tut.',
    'Add your company, role and skills so students can find you.': 'Öğrenciler seni bulabilsin diye şirketini, pozisyonunu ve becerilerini ekle.',
    'Profile strength': 'Profil gücü',
    'Profile photo': 'Profil fotoğrafı',
    'Add a photo': 'Fotoğraf ekle',
    'Upload photo': 'Fotoğraf yükle',
    'Change photo': 'Fotoğrafı değiştir',
    'A clear headshot helps students recognise you. JPG, PNG or WebP.': 'Net bir vesikalık, öğrencilerin seni tanımasına yardımcı olur. JPG, PNG veya WebP.',
    'Remove your profile photo?': 'Profil fotoğrafın kaldırılsın mı?',
    'Photo updated.': 'Fotoğraf güncellendi.',
    'Save your profile first, then add a photo.': 'Önce profilini kaydet, sonra fotoğraf ekle.',
    'That file couldn\'t be read as an image.': 'Bu dosya görsel olarak okunamadı.',
    'That image is too detailed to upload. Try another photo.': 'Bu görsel yüklemek için çok büyük. Başka bir fotoğraf dene.',
    'Add your job title': 'Pozisyonunu ekle',
    'Add your company': 'Şirketini ekle',
    'Add your city': 'Şehrini ekle',
    'Write a short bio': 'Kısa bir biyografi yaz',
    'Turn on “Open to mentoring”': '“Mentorluğa açık” seçeneğini aç',
    'View public profile →': 'Herkese açık profili gör →',
    'Copy profile link': 'Profil bağlantısını kopyala',
    'Short bio': 'Kısa biyografi',
    'What you work on and how students can reach you': 'Ne üzerinde çalıştığın ve öğrencilerin sana nasıl ulaşabileceği',
    'Where you work': 'Çalıştığın yer',
    'Your role': 'Pozisyonun',
    'Full name': 'Ad soyad',
    'Your full name': 'Adın soyadın',
    'Your name': 'Adın',
    'Save profile': 'Profili kaydet',
    'Profile saved.': 'Profil kaydedildi.',
    'Profile updated successfully.': 'Profil başarıyla güncellendi.',
    'Could not save alumni profile.': 'Mezun profili kaydedilemedi.',
    'New alumni profile.': 'Yeni mezun profili.',
    'The profile will appear in the directory.': 'Profil rehberde görünecek.',
    'Add alumni profile': 'Mezun profili ekle',
    'Add profile': 'Profil ekle',
    'Your job posts': 'İlanların',
    'Jobs you posted': 'Verdiğin ilanlar',
    'Go to dashboard': 'Panele git',
    'Go to admin': 'Yönetime git',
    'Log in to see your dashboard': 'Panelini görmek için giriş yap',
    'Log in to manage your directory profile and job posts.': 'Rehber profilini ve ilanlarını yönetmek için giriş yap.',
    'Sign in to view your personal profile.': 'Kişisel profilini görmek için giriş yap.',
    'Access your account settings, role dashboard, and personal records by signing in first.': 'Hesap ayarlarına, paneline ve kişisel kayıtlarına erişmek için önce giriş yap.',
    'Your profile': 'Profilin',
    'Account details': 'Hesap bilgileri',
    'Account type': 'Hesap türü',
    'Manage the details other members see.': 'Diğer üyelerin gördüğü bilgileri yönet.',
    'Your name and department are visible to other members.': 'Adın ve bölümün diğer üyelere görünür.',
    'Activity': 'Etkinlik',
    'Open messages': 'Mesajları aç',

    // ---- Login / register / reset ----
    'Welcome back': 'Tekrar hoş geldin',
    'Welcome back,': 'Tekrar hoş geldin,',
    'Log in to your AlumniSphere account.': 'AlumniSphere hesabına giriş yap.',
    'Password': 'Şifre',
    'Your password': 'Şifren',
    'Keep me logged in': 'Oturumu açık tut',
    'Forgot password?': 'Şifreni mi unuttun?',
    'Forgot your password?': 'Şifreni mi unuttun?',
    'Don\'t have an account?': 'Hesabın yok mu?',
    'Already have an account?': 'Zaten hesabın var mı?',
    'or continue with email': 'veya e-postayla devam et',
    'or sign up with email': 'veya e-postayla kayıt ol',
    'Please enter both your email address and password.': 'Lütfen e-posta adresini ve şifreni gir.',
    'Login failed.': 'Giriş başarısız oldu.',
    'Sign in failed': 'Giriş başarısız oldu',
    'Unable to sign in.': 'Giriş yapılamadı.',
    'Missing credentials': 'Bilgiler eksik',
    'Google sign-in failed': 'Google ile giriş başarısız oldu',
    'Google sign-up failed': 'Google ile kayıt başarısız oldu',
    'Could not authenticate with Google.': 'Google ile kimlik doğrulanamadı.',
    'Unable to sign in with Google.': 'Google ile giriş yapılamadı.',
    'Could not complete LinkedIn authentication.': 'LinkedIn kimlik doğrulaması tamamlanamadı.',
    'Unable to authenticate with LinkedIn.': 'LinkedIn ile kimlik doğrulanamadı.',
    'Create your account': 'Hesabını oluştur',
    'Create account': 'Hesap oluştur',
    'Create Account': 'Hesap oluştur',
    'Join the network of students and graduates.': 'Öğrenci ve mezunlardan oluşan ağa katıl.',
    'Shown in the alumni directory. You can change it later.': 'Mezun rehberinde görünür. Sonradan değiştirebilirsin.',
    'At least 8 characters': 'En az 8 karakter',
    'Confirm password': 'Şifreyi onayla',
    'Repeat password': 'Şifreyi tekrar gir',
    'Password mismatch': 'Şifreler eşleşmiyor',
    'Password too short': 'Şifre çok kısa',
    'Password and confirmation password do not match.': 'Şifre ve onay şifresi eşleşmiyor.',
    'Please provide both your full name and email address.': 'Lütfen adını soyadını ve e-posta adresini gir.',
    'Missing required fields': 'Zorunlu alanlar eksik',
    'Registration failed.': 'Kayıt başarısız oldu.',
    'Registration could not be completed': 'Kayıt tamamlanamadı',
    'Back to Login': 'Girişe dön',
    'Back to log in': 'Girişe dön',
    'Remembered it?': 'Hatırladın mı?',
    'Enter your email and we\'ll send you a link to reset it.': 'E-postanı gir, şifreni sıfırlaman için bir bağlantı gönderelim.',
    'Please enter your account email address.': 'Lütfen hesabının e-posta adresini gir.',
    'Email required': 'E-posta gerekli',
    'Send reset link': 'Sıfırlama bağlantısı gönder',
    'Request link': 'Bağlantı iste',
    'Check your email': 'E-postanı kontrol et',
    'Open the link from the email, or paste the code it contains.': 'E-postadaki bağlantıyı aç ya da içindeki kodu yapıştır.',
    'I already have a reset code': 'Zaten bir sıfırlama kodum var',
    'Reset code': 'Sıfırlama kodu',
    'Paste the code from the email': 'E-postadaki kodu yapıştır',
    'Reset code required': 'Sıfırlama kodu gerekli',
    'Send a new link': 'Yeni bağlantı gönder',
    'Choose a new password': 'Yeni şifre belirle',
    'Set new password': 'Yeni şifre belirle',
    'Pick a password you have not used here before.': 'Burada daha önce kullanmadığın bir şifre seç.',
    'New password': 'Yeni şifre',
    'Confirm new password': 'Yeni şifreyi onayla',
    'New password and confirmation do not match.': 'Yeni şifre ve onayı eşleşmiyor.',
    'Update password': 'Şifreyi güncelle',
    'Password updated': 'Şifre güncellendi',
    'You can now log in with your new password.': 'Artık yeni şifrenle giriş yapabilirsin.',
    'Could not reset password.': 'Şifre sıfırlanamadı.',
    'Unable to reset password.': 'Şifre sıfırlanamadı.',
    'Reset failed': 'Sıfırlama başarısız oldu',
    'Could not send password reset email.': 'Şifre sıfırlama e-postası gönderilemedi.',
    'Contact email': 'İletişim e-postası',

    // ---- 404 ----
    'Error 404': 'Hata 404',
    'We couldn\'t find that page': 'Bu sayfayı bulamadık',
    'The link may be broken or the page may have moved. Head back to the directory or browse open jobs.': 'Bağlantı bozuk olabilir ya da sayfa taşınmış olabilir. Rehbere dön veya açık ilanlara göz at.',

    // ---- Integrations & map ----
    'Integrations & Map': 'Entegrasyonlar ve Harita',
    'Alumni map': 'Mezun haritası',
    'Alumni map & tools': 'Mezun haritası ve araçlar',
    'Where our alumni are': 'Mezunlarımız nerede',
    'See where graduates live and work, and use tools that make it easier to connect.': 'Mezunların nerede yaşayıp çalıştığını gör ve bağlantı kurmayı kolaylaştıran araçları kullan.',
    'Select a city to see who lives there.': 'Orada kimlerin yaşadığını görmek için bir şehir seç.',
    'Loading alumni coordinates...': 'Mezun konumları yükleniyor...',
    'Failed to load map data': 'Harita verileri yüklenemedi',
    'World': 'Dünya',
    'Türkiye': 'Türkiye',
    'Mentorship': 'Mentorluk',
    'Add an event to your calendar': 'Takvimine etkinlik ekle',
    'Get a Google Calendar link or a file for any calendar app.': 'Google Takvim bağlantısı veya herhangi bir takvim uygulaması için dosya al.',
    'Event': 'Etkinlik',
    'Starts': 'Başlangıç',
    'Minutes': 'Dakika',
    'Where it takes place': 'Nerede yapılacak',
    'Create event': 'Etkinlik oluştur',
    'Calendar creation failed': 'Takvim etkinliği oluşturulamadı',
    'Schedule a mentoring call': 'Mentorluk görüşmesi planla',
    'Create a Zoom link for a session between a student and a mentor.': 'Bir öğrenci ile mentor arasındaki görüşme için Zoom bağlantısı oluştur.',
    'Mentor\'s name': 'Mentorun adı',
    'Student\'s name': 'Öğrencinin adı',
    'What you\'ll talk about': 'Ne konuşacağınız',
    'Create link': 'Bağlantı oluştur',
    'Zoom generation failed': 'Zoom bağlantısı oluşturulamadı',
    'Look up a graduate\'s public projects and most-used languages.': 'Bir mezunun herkese açık projelerine ve en çok kullandığı dillere bak.',
    'GitHub username': 'GitHub kullanıcı adı',
    'Look up': 'Ara',
    'Fetch GitHub': 'GitHub\'dan getir',
    'Files and notifications': 'Dosyalar ve bildirimler',
    'Admin tools for uploading files and sending templated notifications.': 'Dosya yükleme ve şablonlu bildirim gönderme için yönetici araçları.',
    'Upload a file': 'Dosya yükle',
    'Upload a profile photo or a CV (image or PDF).': 'Profil fotoğrafı veya CV yükle (görsel ya da PDF).',
    'Upload': 'Yükle',
    'Upload failed.': 'Yükleme başarısız oldu.',
    'Could not read file.': 'Dosya okunamadı.',
    'Choose File (Image or PDF)': 'Dosya seç (görsel veya PDF)',
    'Send a notification': 'Bildirim gönder',
    'Send Notification': 'Bildirim gönder',
    'Recipient Email': 'Alıcı e-postası',
    'Recipient Name': 'Alıcı adı',
    'Notification Template': 'Bildirim şablonu',
    'Trigger templated alumni reunion invitations, job alerts, or verification emails.': 'Şablonlu mezun buluşması davetleri, ilan bildirimleri veya doğrulama e-postaları gönder.',
    'Dispatch failed': 'Gönderim başarısız oldu',
    'Asset Category': 'Dosya kategorisi',
    'Service status': 'Servis durumu',
    'Service status and developer notes. Visible to admins only.': 'Servis durumu ve geliştirici notları. Yalnızca yöneticiler görebilir.',
    'API: checking…': 'API: kontrol ediliyor…',
    'API: online': 'API: çevrim içi',
    'API: offline': 'API: çevrim dışı',
    'Database: checking…': 'Veritabanı: kontrol ediliyor…',
    'Database: connected': 'Veritabanı: bağlı',
    'Database: not connected': 'Veritabanı: bağlı değil',
    'Created via AlumniSphere Events Hub': 'AlumniSphere Etkinlik Merkezi ile oluşturuldu',

    // ---- Departments ----
    'Aerospace Engineering': 'Uçak ve Uzay Mühendisliği',
    'Architecture': 'Mimarlık',
    'Bioengineering': 'Biyomühendislik',
    'Biomedical Engineering': 'Biyomedikal Mühendisliği',
    'Business Administration': 'İşletme',
    'Chemical Engineering': 'Kimya Mühendisliği',
    'Chemistry': 'Kimya',
    'Civil Engineering': 'İnşaat Mühendisliği',
    'Computer Education & Instructional Technology': 'Bilgisayar ve Öğretim Teknolojileri Eğitimi',
    'Computer Engineering': 'Bilgisayar Mühendisliği',
    'Cybersecurity & Networks': 'Siber Güvenlik ve Ağlar',
    'Data Science & AI': 'Veri Bilimi ve Yapay Zekâ',
    'Dentistry': 'Diş Hekimliği',
    'Economics': 'İktisat',
    'Electrical Engineering': 'Elektrik Mühendisliği',
    'Electrical & Electronics Engineering': 'Elektrik-Elektronik Mühendisliği',
    'English Language & Literature': 'İngiliz Dili ve Edebiyatı',
    'English Language Teaching': 'İngilizce Öğretmenliği',
    'Environmental Engineering': 'Çevre Mühendisliği',
    'Food Engineering': 'Gıda Mühendisliği',
    'Gastronomy & Culinary Arts': 'Gastronomi ve Mutfak Sanatları',
    'Graphic Design': 'Grafik Tasarım',
    'Guidance & Psychological Counseling': 'Rehberlik ve Psikolojik Danışmanlık',
    'History': 'Tarih',
    'Industrial Design': 'Endüstriyel Tasarım',
    'Industrial Engineering': 'Endüstri Mühendisliği',
    'Interior Architecture & Environmental Design': 'İç Mimarlık ve Çevre Tasarımı',
    'International Trade & Finance': 'Uluslararası Ticaret ve Finansman',
    'Journalism': 'Gazetecilik',
    'Law': 'Hukuk',
    'Logistics Management': 'Lojistik Yönetimi',
    'Management Information Systems': 'Yönetim Bilişim Sistemleri',
    'Materials Science & Engineering': 'Malzeme Bilimi ve Mühendisliği',
    'Mathematics': 'Matematik',
    'Mechanical Engineering': 'Makine Mühendisliği',
    'Mechatronics Engineering': 'Mekatronik Mühendisliği',
    'Medicine': 'Tıp',
    'Molecular Biology & Genetics': 'Moleküler Biyoloji ve Genetik',
    'New Media & Communication': 'Yeni Medya ve İletişim',
    'Nursing': 'Hemşirelik',
    'Nutrition & Dietetics': 'Beslenme ve Diyetetik',
    'Pharmacy': 'Eczacılık',
    'Philosophy': 'Felsefe',
    'Physics': 'Fizik',
    'Physiotherapy & Rehabilitation': 'Fizyoterapi ve Rehabilitasyon',
    'Political Science & International Relations': 'Siyaset Bilimi ve Uluslararası İlişkiler',
    'Psychology': 'Psikoloji',
    'Public Administration': 'Kamu Yönetimi',
    'Public Relations & Advertising': 'Halkla İlişkiler ve Reklamcılık',
    'Radio, Television & Cinema': 'Radyo, Televizyon ve Sinema',
    'Sociology': 'Sosyoloji',
    'Software Engineering': 'Yazılım Mühendisliği',
    'Translation & Interpreting': 'Mütercim-Tercümanlık',
    'Urban & Regional Planning': 'Şehir ve Bölge Planlama',
    'Visual Communication Design': 'Görsel İletişim Tasarımı',

    // ---- Placeholders ----
    'e.g. Ahmet Yılmaz': 'örn. Ahmet Yılmaz',
    'e.g. Alumni meetup': 'örn. Mezun buluşması',
    'e.g. Backend Intern': 'örn. Backend Stajyeri',
    'e.g. Computer Engineering': 'örn. Bilgisayar Mühendisliği',
    'e.g. Google': 'örn. Google',
    'e.g. Peak Tech': 'örn. Peak Tech',
    'e.g. React, data analysis, cloud': 'örn. React, veri analizi, bulut',
    'e.g. Remote / Istanbul': 'örn. Uzaktan / İstanbul',
    'e.g. Senior Engineer': 'örn. Kıdemli Mühendis'
  };

  // Strings that carry a value: [pattern, replacement builder].
  var PATTERNS = [
    [/^(\d+) (?:people|alumni|graduates)$/, function (m) { return m[1] + ' kişi'; }],
    [/^(\d+) graduates? in (\d+) cit(?:y|ies)$/, function (m) { return m[2] + ' şehirde ' + m[1] + ' mezun'; }],
    [/^(\d+) graduates?$/, function (m) { return m[1] + ' mezun'; }],
    [/^1 person$/, function () { return '1 kişi'; }],
    [/^(\d+) jobs?$/, function (m) { return m[1] + ' ilan'; }],
    [/^(\d+) applications?$/, function (m) { return m[1] + ' başvuru'; }],
    [/^(\d+) applicants?$/, function (m) { return m[1] + ' başvuran'; }],
    [/^(\d+) mentors?$/, function (m) { return m[1] + ' mentor'; }],
    [/^We sent a confirmation link to (.+)\.$/, function (m) { return 'Doğrulama bağlantısını ' + m[1] + ' adresine gönderdik.'; }],
    [/^Notifications \((\d+) unread\)$/, function (m) { return 'Bildirimler (' + m[1] + ' okunmamış)'; }],
    [/^Your application for (.+) is now (.+)\.$/, function (m) { return m[1] + ' ilanına başvurunun durumu: ' + (tr(m[2]) || m[2]) + '.'; }],
    [/^(.+) applied to (.+)\.$/, function (m) { return m[1] + ', ' + m[2] + ' ilanına başvurdu.'; }],
    [/^New announcement: (.+)$/, function (m) { return 'Yeni duyuru: ' + m[1]; }],
    [/^(\d+) announcements$/, function (m) { return m[1] + ' duyuru'; }],
    [/^(\d+) results?$/, function (m) { return m[1] + ' sonuç'; }],
    [/^Posted (\d+) days? ago$/, function (m) { return m[1] + ' gün önce yayınlandı'; }],
    [/^Posted (\d+) weeks? ago$/, function (m) { return m[1] + ' hafta önce yayınlandı'; }],
    [/^Closes in (\d+) days?$/, function (m) { return m[1] + ' gün içinde kapanıyor'; }],
    [/^Closes tomorrow$/, function () { return 'Yarın kapanıyor'; }],
    [/^Closes (.+)$/, function (m) { return 'Son başvuru: ' + m[1]; }],
    [/^Closed (.+)$/, function (m) { return 'Kapandı: ' + m[1]; }],
    [/^Class of (\d{4})$/, function (m) { return m[1] + ' mezunu'; }],
    [/^(.+) · Class of (\d{4})$/, function (m) { return tr(m[1]) + ' · ' + m[2] + ' mezunu'; }],
    [/^Submitted (.+)$/, function (m) { return 'Gönderildi: ' + m[1]; }],
    [/^Applied (.+)$/, function (m) { return 'Başvuru: ' + m[1]; }],
    [/^You: (.*)$/, function (m) { return 'Sen: ' + m[1]; }],
    [/^Ask (.+) for advice$/, function (m) { return m[1] + ' kişisinden tavsiye iste'; }],
    [/^(.+) is open to mentoring\.$/, function (m) { return m[1] + ' mentorluğa açık.'; }],
    [/^(.+) will get your name and email \((.+)\) so they can reply\.$/, function (m) { return m[1] + ', yanıt verebilmesi için adını ve e-postanı (' + m[2] + ') görecek.'; }],
    [/^Status for (.+)$/, function (m) { return m[1] + ' için durum'; }],
    [/^Progress: (.+)$/, function (m) { return 'İlerleme: ' + tr(m[1]); }],
    [/^Application marked as (.+)\.$/, function (m) { return 'Başvuru durumu: ' + tr(m[1].charAt(0).toUpperCase() + m[1].slice(1)) + '.'; }],
    [/^Application sent for (.+)$/, function (m) { return m[1] + ' için başvuru gönderildi'; }],
    [/^Job posted: (.+)$/, function (m) { return 'İlan yayınlandı: ' + m[1]; }],
    [/^"(.+)" was posted\.$/, function (m) { return '"' + m[1] + '" yayınlandı.'; }],
    [/^(.+) was added to the directory\.$/, function (m) { return m[1] + ' rehbere eklendi.'; }],
    [/^Delete your conversation with (.+)\? This removes it for both of you\.$/, function (m) { return m[1] + ' ile konuşman silinsin mi? Bu işlem ikiniz için de siler.'; }],
    [/^The job could not be posted\. (.*)$/, function (m) { return 'İlan yayınlanamadı. ' + m[1]; }],
    [/^The profile could not be saved\. (.*)$/, function (m) { return 'Profil kaydedilemedi. ' + m[1]; }],
    [/^Your application could not be submitted\. (.*)$/, function (m) { return 'Başvurun gönderilemedi. ' + m[1]; }],
    [/^(\d+)% complete$/, function (m) { return '%' + m[1] + ' tamamlandı'; }],
    [/^(.+) hasn't written a bio yet\.$/, function (m) { return m[1] + ' henüz bir biyografi yazmamış.'; }],
    [/^(.+) is open to mentoring\. You can continue the conversation in Messages\.$/, function (m) { return m[1] + ' mentorluğa açık. Konuşmaya Mesajlar\'dan devam edebilirsin.'; }],
    [/^Hi (.+), I'm an? (?:(.+) )?student and…$/, function (m) { return 'Merhaba ' + m[1] + ', ben ' + (m[2] ? (tr(m[2]) || m[2]) + ' ' : '') + 'öğrencisiyim ve…'; }],
    [/^(.+) · (\d{4})$/, function (m) { var d = tr(m[1]); return d ? d + ' · ' + m[2] : null; }],
    [/^(.+) at (.+) — AlumniSphere$/, function (m) { return m[1] + ' · ' + m[2] + ' — AlumniSphere'; }],
    [/^Welcome back, (.+)$/, function (m) { return 'Tekrar hoş geldin, ' + m[1]; }]
  ];

  function tr(text) {
    if (Object.prototype.hasOwnProperty.call(TR, text)) return TR[text];
    for (var i = 0; i < PATTERNS.length; i++) {
      var m = PATTERNS[i][0].exec(text);
      if (m) return PATTERNS[i][1](m);
    }
    return null;
  }

  // Translate a raw string, keeping surrounding whitespace. Returns null if unknown.
  function translateRaw(raw) {
    if (!raw || !/[A-Za-z]/.test(raw)) return null;
    var lead = raw.match(/^\s*/)[0];
    var trail = raw.match(/\s*$/)[0];
    var core = raw.slice(lead.length, raw.length - trail.length).replace(/\s+/g, ' ');
    if (!core || core.length > 400) return null;
    var out = tr(core);
    return out == null || out === core ? null : lead + out + trail;
  }

  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, CODE: 1, PRE: 1, NOSCRIPT: 1 };
  // Elements that hold text people wrote (chat bubbles, bios, cover letters).
  var USER_CONTENT = /(^|\s)(bubble|user-content|person-bio|alumni-bio|job-description|app-cover-letter)(\s|$)/;
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  function skipped(el) {
    for (var n = el; n && n.nodeType === 1; n = n.parentNode) {
      if (SKIP_TAGS[n.tagName] || n.hasAttribute('data-no-i18n') || n.isContentEditable || USER_CONTENT.test(n.className)) return true;
    }
    return false;
  }

  function translateText(node) {
    var parent = node.parentNode;
    if (!parent || parent.nodeType !== 1 || skipped(parent)) return;
    var out = translateRaw(node.nodeValue);
    if (out != null) node.nodeValue = out;
  }

  function translateAttrs(el) {
    for (var i = 0; i < ATTRS.length; i++) {
      var v = el.getAttribute(ATTRS[i]);
      if (v) {
        var out = translateRaw(v);
        if (out != null) el.setAttribute(ATTRS[i], out);
      }
    }
    if (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button') && el.value) {
      var val = translateRaw(el.value);
      if (val != null) el.value = val;
    }
  }

  function translateTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { translateText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (skipped(root)) return;
      translateAttrs(root);
    }
    var walker = document.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */, {
      acceptNode: function (n) {
        if (n.nodeType === 1 && (SKIP_TAGS[n.tagName] || n.hasAttribute('data-no-i18n') || USER_CONTENT.test(n.className))) return 2; // reject subtree
        return 1;
      }
    });
    var n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === 3) translateText(n);
      else translateAttrs(n);
    }
  }

  function translateTitle() {
    var t = translateRaw(document.title);
    if (t != null) document.title = t;
  }

  function setLang(next) {
    try { global.localStorage.setItem(STORAGE_KEY, next === 'tr' ? 'tr' : 'en'); } catch (e) { /* ignore */ }
    global.location.reload();
  }

  // A small TR/EN switch in the navbar. nav-role.js leaves [data-chrome] children alone.
  function mountToggle() {
    var right = document.querySelector('.navbar .nav-right');
    if (!right || right.querySelector('[data-chrome="lang"]')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-toggle-btn';
    btn.setAttribute('data-chrome', 'lang');
    btn.setAttribute('data-no-i18n', '');
    btn.setAttribute('lang', lang === 'tr' ? 'en' : 'tr');
    btn.textContent = lang === 'tr' ? 'EN' : 'TR';
    btn.title = lang === 'tr' ? 'Switch to English' : 'Türkçe\'ye geç';
    btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('click', function () { setLang(lang === 'tr' ? 'en' : 'tr'); });
    var theme = right.querySelector('#themeToggleBtn');
    if (theme) right.insertBefore(btn, theme); else right.insertBefore(btn, right.firstChild);
  }

  global.AlumniI18n = { lang: lang, t: function (s) { return lang === 'tr' ? (tr(s) || s) : s; }, setLang: setLang, mountToggle: mountToggle };

  if (lang === 'tr') {
    document.documentElement.setAttribute('lang', 'tr');

    // Dialogs built from English strings.
    var nativeConfirm = global.confirm, nativeAlert = global.alert;
    global.confirm = function (msg) { return nativeConfirm.call(global, translateRaw(String(msg)) || msg); };
    global.alert = function (msg) { return nativeAlert.call(global, translateRaw(String(msg)) || msg); };

    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === 'childList') {
          for (var j = 0; j < r.addedNodes.length; j++) translateTree(r.addedNodes[j]);
        } else if (r.type === 'characterData') {
          translateText(r.target);
        } else if (r.type === 'attributes' && r.target.nodeType === 1 && !skipped(r.target)) {
          translateAttrs(r.target);
        }
      }
      translateTitle();
    });
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS.concat(['value'])
    });
  }

  function ready() {
    if (lang === 'tr') { translateTitle(); translateTree(document.body); }
    mountToggle();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})(window);
