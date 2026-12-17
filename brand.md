# AlumniSphere Brand Kit

AlumniSphere, mezunların üniversiteleriyle ve birbirleriyle bağını kariyer, mentorluk ve fırsatlar üzerinden sürdüren bir mezun ağı platformudur.

> **Marka vaadi:** Mezuniyet biter; bağlantılar devam eder.  
> **Tagline:** Connections that outlast graduation.

AlumniSphere adı, logosu, metinleri ve görsel kimliği bağımsızdır; [`DESIGN.md`](./DESIGN.md) ilk sürümde yararlanılan tasarım analizini arşiv olarak saklar. Kaynak ve lisans bildirimi [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) dosyasında yer alır.

## Marka karakteri

| İlke | Deneyimde karşılığı |
| --- | --- |
| **Bağlılık** | Mezunlar, öğrenciler ve üniversite aynı ağın parçalarıdır. |
| **İlerleme** | Mentorluk ve kariyer fırsatları somut sonraki adımlarla sunulur. |
| **Güven** | Profil, istatistik ve sistem durumu abartısız ve anlaşılırdır. |
| **Netlik** | Bilgi kolay taranır; eylemler sonucu açıkça anlatır. |

### Kime konuşuyoruz?

- **Mezunlara:** Yeniden bağ kurma ve katkıda bulunma fırsatları.
- **Öğrencilere:** Mentorlara, kariyer örneklerine ve iş fırsatlarına erişim.
- **Üniversite ekiplerine:** Mezun ağı ve kariyer gelişimi için anlaşılır görünürlük.

## Logo ve ad kullanımı

- Ürün adı her zaman **AlumniSphere** yazılır; `Alumni` ve `Sphere` arasına boşluk konmaz.
- Wordmark **Source Serif 4** ile yazılır.
- Kep çizgisi ürün ikonudur: bordo kare zeminde fildişi çizgi, `4px` köşe; gölge ve gradyan eklenmez.

## Renk sistemi

Görsel dil bir yazılım ürünü değil, bir okul yıllığıdır: fildişi kâğıt, lacivert mürekkep, bordo ve altın vurgular.
Renklerin kaynağı [`client/public/site-chrome.css`](./client/public/site-chrome.css) dosyasının sonundaki "Identity" bölümüdür (bu bölüm `styles.css` ve `theme.css` tokenlarını ezer).

### Açık tema — varsayılan

| Rol | Token | Değer | Kullanım |
| --- | --- | --- | --- |
| Kâğıt | `--paper` | `#f6f3ec` | Sayfa zemini |
| Yüzey | `--surface` | `#fffdf8` | Kartlar, formlar |
| Ton | `--surface-tint` | `#efe9dd` | Seçili/hover zeminleri |
| Mürekkep | `--ink` | `#1a2233` | Başlık ve önemli metin |
| Yardımcı metin | `--muted` | `#5a6273` | Metadata (kâğıtta 5.5:1) |
| Birincil eylem | `--button-primary` | `#1c3557` | Lacivert düğmeler |
| Bağlantı | `--green` | `#1f4f86` | Metin bağlantıları ve aktif durumlar (token adı tarihsel) |
| Okul rengi | `--brand` / `--clay` | `#8b2635` | Logo, üst şerit, küçük etiketler |
| Altın | `--gold` | `#8a6212` | İnce çizgiler, kart üst kenarı |
| Alt bant | `--band` | `#1c3557` | Alt bilgi zemini |

### Koyu tema

`data-theme="dark"`: zemin `#11151c`, yüzeyler `#181d26` / `#1e2430`, metin sıcak fildişi `#efe9dd`, bağlantılar `#9dbde3`, bordo vurgu `#e49aa3`, altın `#e3bf74`. Birincil düğme fildişi zeminde koyu metin olur.

Başarı, uyarı ve hata durumlarında `--success`, `--warning` ve `--danger` kullanılır; durumlar yalnızca renkle anlatılmaz. Tüm metin/zemin çiftleri en az 4.5:1 kontrast sağlar.

## Tipografi

| Rol | Yazı tipi | Kullanım |
| --- | --- | --- |
| Başlık ve wordmark | **Source Serif 4** | h1–h3, hero, sayılar, logo yazısı |
| Arayüz ve gövde | **Inter** | Gövde metni, navigasyon, form ve eylemler |

İki yazı tipi de sitenin kendi sunucusundan yüklenir (`client/public/fonts/`). Başlıklar `600` ağırlıkta, gövde metni `14–16px` ve yaklaşık `1.5` satır yüksekliğindedir.

## Yerleşim, şekil ve hareket

- İçerik en fazla `1200–1280px` genişliğinde; mobil yatay boşluk en az `18px` olmalıdır.
- Hiyerarşiyi tipografi, boşluk ve ayırıcılarla kur; mezun profil ve fırsatlarını tekrar eden kart yığınlarına dönüştürme.
- Düğmeler ve giriş alanları `4px`, kartlar `6px` köşe yarıçapındadır; hap (pill) düğme kullanılmaz.
- Üstte ince bordo şerit, altta altın çizgili lacivert alt bilgi bandı her sayfayı çerçeveler.
- Gölge yalnızca mockup veya belirgin yükseltilmiş yüzey gerektiğinde kullanılmalıdır.
- Koyu ve açık tema aynı içerik hiyerarşisini ve kontrast hedefini korur.
- Hareket kısa ve ölçülüdür; `prefers-reduced-motion` tercihi korunur.

## Ses ve mesajlaşma

Ton profesyonel, sıcak ve doğrudandır. Kısa eylem cümleleri kullan; başarıyı veya kariyer sonucunu abartma. Bir eylem metni tıklanınca ne olacağını açıkça anlatmalıdır.

### Tasarım üretim özeti

> AlumniSphere'i net, güvenilir ve teknoloji odaklı bir mezun ağı olarak tasarla. Inter ve Geist Mono, beyaz/siyah yüzeyler, mint vurgular, pill CTA'lar ve ölçülü `8–12px` köşeler kullan. Mintlify'nin ayırt edici marka varlıklarını veya illüstrasyonlarını kopyalama; kişilere, mentorluğa ve kariyer fırsatlarına özgü içerik hiyerarşisini koru. [`DESIGN.md`](./DESIGN.md) ve [`client/public/styles.css`](./client/public/styles.css) kurallarını izle.
