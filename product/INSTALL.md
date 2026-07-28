# Install Databridge Dash (15 minutes, no coding)

Versi Bahasa Indonesia ada di bagian bawah.

## What you received

- `apps-script/` folder: 11 files that become the dashboard
- `DatabridgeDash-Sample-Data.xlsx`: a ready workbook with example data on every
  supported source, so you can see the dashboard working before using your own
- `BUYER-GUIDE.md`: how to use the dashboard day to day
- `NOTICE.txt` and `LICENSE.txt`: your usage terms

## Fastest path: import the sample workbook

If you want to see Databridge Dash working in two minutes: create a new Google Sheet,
File menu, Import, Upload, choose `DatabridgeDash-Sample-Data.xlsx`, and pick
"Insert new sheet(s)". You get one tab per source (Google, Meta, TikTok,
LinkedIn, YouTube organic, GA4, AppsFlyer, Store sales, and a grouping tab).
Then follow the steps below to add the dashboard code, and it configures itself
from those tabs. When you understand the layout, swap each tab for your own
export or delete the ones you do not use.

## Step 1: open Apps Script

1. Open the Google Sheet that holds (or will hold) your ad exports. A new
   empty spreadsheet works fine too.
2. Menu: Extensions, then Apps Script. A new tab opens with an empty `Code.gs`.

## Step 2: create the files

In the Apps Script editor, use the plus button next to Files. Create each item
below, then paste in the content of the matching file from `apps-script/`:

| Create as (exact name) | Type | Paste from |
|---|---|---|
| `Code` | Script | Code.gs |
| `ConfigService` | Script | ConfigService.gs |
| `DataService` | Script | DataService.gs |
| `License` | Script | License.gs |
| `Demo` | Script | Demo.gs |
| `js_shared` | HTML | js_shared.html |
| `styles_shared` | HTML | styles_shared.html |
| `geo_data` | HTML | geo_data.html |
| `sidebar` | HTML | sidebar.html |
| `dashboard` | HTML | dashboard.html |
| `setApiKey` | HTML | setApiKey.html |

Names matter: `js_shared`, not `js-shared` or `JsShared`. When you create an
HTML file the editor pre-fills a skeleton; select all and replace it.

For the default `Code.gs` that already exists: rename it stays `Code`, just
replace its content.

## Step 3: the manifest

1. Click the gear icon (Project Settings) and enable
   "Show appsscript.json manifest file in editor".
2. Open `appsscript.json` in the file list and replace its content with the
   `apps-script/appsscript.json` from this folder.

## Step 4: save, reload, authorize

1. Press Ctrl+S. Fix any red banner before continuing (usually a half-pasted file).
2. Go back to the spreadsheet tab and reload the page.
3. A "Databridge Dash" menu appears within a few seconds.
4. Click Databridge Dash, then Open Dashboard. Google asks for permission once:
   Continue, choose your account, then Advanced, "Go to Databridge Dash", Allow.
   The warning appears because the code lives in your own spreadsheet, not a
   published store app. The permissions cover only this one spreadsheet.

Signed in to several Google accounts in one browser? Use a window with only
the account that owns the spreadsheet, or authorization fails with a storage
error.

## Step 5: see it work

Click Databridge Dash, then Insert Demo Data. Six sample tabs appear and the
dashboard opens fully configured. When you are ready, paste your own exports
into their own tabs and open the dashboard again: it configures itself from
your tabs. `BUYER-GUIDE.md` covers everything from there.

---

# Instalasi Databridge Dash (15 menit, tanpa coding)

## Isi paket

- Folder `apps-script/`: 11 file yang menjadi dashboard
- `BUYER-GUIDE.md`: cara pakai sehari-hari (bahasa Inggris)
- `NOTICE.txt` dan `LICENSE.txt`: ketentuan penggunaan

## Langkah 1: buka Apps Script

1. Buka Google Sheet tempat data ekspor iklan Anda (spreadsheet kosong baru
   juga bisa).
2. Menu: Extensions, lalu Apps Script. Tab baru terbuka dengan `Code.gs` kosong.

## Langkah 2: buat file-filenya

Di editor Apps Script, klik tombol plus di sebelah Files. Buat setiap item
pada tabel di atas (bagian Step 2), lalu tempel isinya dari folder
`apps-script/`. Nama harus persis: `js_shared`, bukan `js-shared`. Saat
membuat file HTML, editor mengisi kerangka bawaan; blok semua lalu ganti.

## Langkah 3: manifest

Klik ikon gerigi (Project Settings), aktifkan "Show appsscript.json manifest
file in editor", lalu ganti isi `appsscript.json` dengan file dari paket ini.

## Langkah 4: simpan, muat ulang, izinkan

Ctrl+S, kembali ke tab spreadsheet, muat ulang halaman. Menu "Databridge Dash"
muncul. Klik Open Dashboard; Google meminta izin sekali: Continue, pilih akun,
lalu Advanced, "Go to Databridge Dash", Allow. Peringatan itu muncul karena kode
berada di spreadsheet Anda sendiri, bukan aplikasi store; izinnya hanya
mencakup spreadsheet ini saja.

Login lebih dari satu akun Google di browser yang sama sering menyebabkan
error izin. Pakai jendela browser dengan satu akun saja.

## Langkah 5: coba dulu

Klik Databridge Dash, lalu Insert Demo Data. Enam tab contoh dibuat dan dashboard
langsung jalan. Setelah itu tempel data ekspor Anda sendiri ke tab
masing-masing dan buka dashboard lagi: konfigurasi berjalan otomatis.
