# YouTube Manager

Tool chạy trên máy của bạn để xem số liệu tất cả kênh YouTube ở một chỗ và upload video bằng YouTube API thay cho upload tay.

- Không cần cài thêm thư viện: máy chủ chỉ dùng Node.js 18 trở lên. Giao diện đã được build sẵn trong `web/dist`.
- Chạy được cả **Windows** và **Mac** với cùng một thư mục (xem mục *Dùng trên cả Windows và Mac*).
- Chỉ chạy trên máy này (`http://127.0.0.1:5177`). Token của các kênh lưu ở `data\tokens\`, **không chia sẻ thư mục `data` và file `client_secret*.json` cho ai**.

## Chạy

- **Windows:** nhấp đúp **`START.bat`**.
- **Mac:** nhấp đúp **`START.command`** (lần đầu macOS có thể hỏi: chuột phải → Mở).

Trình duyệt sẽ mở `http://127.0.0.1:5177` (cổng bận thì tool tự dùng 5178, 5179…). Giữ cửa sổ dòng lệnh mở trong lúc dùng (đóng = tắt tool).

## Dùng trên cả Windows và Mac

- **Một thư mục cho cả hai máy.** Tool tự lấy thư mục chứa nó làm gốc (`…/Youtube/yt-manager` → gốc `…/Youtube`), nên ổ `D:\`, `E:\` hay `/Volumes/…` đều chạy. Cách gọn nhất: để cả thư mục `Youtube` trên **ổ SSD rời định dạng exFAT**, cắm vào máy nào dùng máy đó (nhớ *Eject* trước khi rút). Không nên để cả thư mục trong Google Drive / Dropbox: video nặng và dễ xung đột file.
- **Trạng thái từng tập** (đã chọn video dài, khớp đã từ chối, phiên upload dở…) lưu theo đường dẫn tương đối nên hai máy thấy như nhau. Dữ liệu của bản cũ (mã theo `D:\Youtube\…`) được tự chuyển sang khi chạy lần đầu.
- **Đường dẫn trong Cài đặt** ghi ở máy này mà máy kia không có thì tool tự đổi theo thư mục gốc của máy kia.
- **ffmpeg** (đổi thumbnail > 2MB, soát video): Windows dùng bản trong `squirrel-explains`; Mac cài `brew install ffmpeg` (hoặc chép ffmpeg + ffprobe vào `Youtube/_tools/mac`).
- **Không chạy hai nơi cùng lúc.** Tool ghi khoá `Youtube/.yt-manager-lock.json` mỗi phút. Bản thứ hai mở lên (máy khác, cửa sổ khác, hoặc bản `yt-manager` cũ đang mở ở cổng 5177) sẽ vào **chế độ chỉ xem**: tắt tự upload và tự đăng bình luận để không đăng trùng; tắt bên kia thì 1–3 phút sau bản này tự bật lại.
- **Lần đầu chạy một bản mới đặt cạnh bản cũ** (vd `yt-manager-2` cạnh `yt-manager`): nếu chưa có `data/`, tool tự chép kênh đã kết nối, studio, trạng thái tập, cài đặt và `client_secret*.json` từ bản cũ sang. Bản cũ chỉ bị đọc, không bị sửa.
- Soát video trên Mac: bấm đúp `qc/SOAT-VIDEO.command` rồi kéo thả video vào cửa sổ, Enter.

## Kết nối kênh (làm 1 lần cho mỗi kênh)

1. Vào **Cài đặt → + Kết nối kênh**.
2. Đăng nhập Gmail sở hữu kênh, **chọn đúng kênh**. Brand Account hiện như một tài khoản riêng trong danh sách.
3. Google báo “Google chưa xác minh ứng dụng này” → bấm **Nâng cao → Đi tới … (không an toàn)**, tích **tất cả** các ô quyền → Tiếp tục.
4. Quay về tool, đặt **alias** ngắn cho kênh (vd `pov`, `tamlinh`, `phatminh`). Alias này dùng trong `upload.json`.

Lặp lại cho từng kênh. Một Gmail có nhiều kênh thì bấm “Kết nối kênh” nhiều lần, mỗi lần chọn một kênh.

## Xem số liệu

- **Tổng quan**: sub, view, giờ xem, doanh thu 28 ngày của tất cả kênh, so với 28 ngày trước đó.
- **Trang kênh**: biểu đồ view / phút xem / doanh thu theo ngày, sub tăng giảm, nguồn traffic, top video, video mới đăng.
- Tự làm mới mỗi 6 giờ khi tool đang chạy (đổi trong Cài đặt). YouTube Analytics thường trễ 1–2 ngày.

## Tạo upload.json tự động từ các studio (tab “Studio → upload”)

Tool đọc thẳng các thư mục studio trong `D:\Youtube` và gói đăng mà các skill đã xuất ra (`05-PACKAGE-*.md`, `05-TIEU-DE-*`, `UPLOAD-YOUTUBE.md`, `*_youtube_title_description.txt`, `upload-info.txt`, `youtube-*.txt`). Từ đó tool lấy:

- **Tiêu đề**: nếu tên file video trùng một phương án trong gói thì lấy phương án đó (giữ dấu câu), không thì lấy phương án được đánh dấu ⭐ / ★ / “nên dùng” / “khuyên dùng”. Bạn sửa hoặc chọn tiêu đề khác ngay trong ô tiêu đề trước khi tạo.
- **Mô tả, tag, playlist, bình luận ghim, giờ đăng** (Flag Frenzy có `POST:`). Gói không có mục tag thì lấy hashtag.
- **Thumbnail**: ưu tiên `thumbnail.png/jpg`, rồi file có `NEW/MOI`, `-A`. File > 2MB được tự chuyển sang `…-youtube.jpg` bằng ffmpeg có sẵn trong `D:\Youtube\squirrel-explains`.
- **Phụ đề** `.srt` (bật/tắt theo studio). Mỗi file phụ đề tốn 400 unit quota, tập 9 thứ tiếng ≈ 3.600 unit.

Các studio đã khai báo sẵn: tâm linh, POV, Phát Minh, Invented, Tiền Kể Chuyện, Pocket Legions, High Ground Files (terrain), Money Multiverse, self-improvement, Japan-Health, Flag Frenzy, Chinese Glow, Gia đình chữ Hán, truyện tiếng Trung (Anna), Nam's Tokyo Share House.

### Tool biết tập nào đã lên kênh bằng cách nào

Theo thứ tự ưu tiên:
1. **Upload bằng tool**: có `upload.result.json` cạnh video → *Đã upload*.
2. **Bạn đánh dấu tay**: chọn video tương ứng trong ô “Đã đăng tay rồi?” hoặc bấm “Đúng, đã đăng” → lưu trong `data\studios.json` (`posted`).
3. **Tự khớp tiêu đề** với toàn bộ video của kênh (kể cả riêng tư / hẹn giờ). Tool so tiêu đề nên dùng, mọi phương án trong gói đăng và tên file video (bỏ dấu, hoa thường, dấu câu). Phần đuôi sau dấu `|` được bỏ qua khi so, nên `… | Truyện Ma` và `… | Truyện Ma Dân Gian` vẫn khớp. Mỗi video trên kênh chỉ ghép với 1 tập.
   - giống ≥ 75% → **Đã có trên kênh** (bấm “Không phải video này” nếu sai)
   - 45–75% → **Có thể đã đăng?** → bạn bấm “Đúng, đã đăng” hoặc “Không phải”
   - dưới 45% → coi là chưa đăng. Nếu bạn đã đổi hẳn tiêu đề trên YouTube thì chọn tay.

Studio chưa gắn với kênh đã kết nối thì không đối chiếu được (tool tự gắn nếu tên studio trùng tên kênh).

Cách dùng:
1. Kết nối kênh trong Cài đặt. Ở tab Studio, chọn **Kênh** cho từng studio (hoặc đặt alias kênh trùng alias gợi ý: `tamlinh`, `pov`, `phatminh`, `invented`, `tienkechuyen`, `pocketlegions`, `highground`, `moneymultiverse`, `voiceinside`, `jphealth`, `flagfrenzy`, `chineseglow`, `hanziviet`, `anna`, `learnjapanese`).
2. Bấm **Quét lại**. Tập nào có tiêu đề trùng video đã có trên kênh sẽ hiện **Đã có trên kênh** và bị khoá, để không đăng trùng.
3. Chọn các tập mới, kiểm tra tiêu đề, bấm **Tạo upload.json**. File được ghi cạnh video. Sau đó sang tab **Upload** để upload.

Đường dẫn của từng studio nằm trong `data\studios.json`. Studio mới hoặc đổi cấu trúc thư mục thì sửa file này (`root`, `episodes`, `videoDirs`, `extraDirs`).

## Phụ đề nhiều thứ tiếng & bản dịch tiêu đề/mô tả

- **Upload bằng tool**: tool tự tải mọi file trong `captions` và gửi `localizations` (bản dịch tiêu đề + mô tả) cùng video.
- **Video đăng tay trong Studio** (trong lúc chưa audit): ở tab Upload, tập đã lên kênh có nút **Đẩy N phụ đề + bản dịch tiêu đề**. Tool bỏ qua thứ tiếng video đã có phụ đề, rồi ghi lại vào `upload.result.json`. Cách này không bị khoá riêng tư như upload video.
- Tab Studio tự đọc bản dịch tiêu đề/mô tả trong gói đăng (bảng `| vi | Tiêu đề | Mô tả |` hoặc khối `**Tiếng Việt**`). Mô tả dịch được ghép thêm phần Chapters / từ vựng / hashtag của mô tả gốc.
- Quota: mỗi file phụ đề 400 unit, bản dịch tiêu đề ~50 unit. Một tập 10 thứ tiếng ≈ 4.100 unit, quota ngày 10.000 → khoảng 2 tập/ngày.

## Dồn sức vào đâu (tab “Dồn sức vào đâu”)

- Xếp hạng kênh bằng luật cố định (`lib/advice.js`, mục `RULES`), chỉ đọc số liệu đã lưu: không tốn quota, không dùng AI.
- Điểm = vị trí so với các kênh khác của bạn về view trung vị (1.000 view Shorts tính ngang 8 view dài, sửa ở `longPer1000Shorts`), phút xem mỗi video và sub mỗi video.
- Kênh dưới 8 video / 14 ngày (hoặc 5 video / 28 ngày) ghi **Chưa đủ dữ liệu**. Kênh dưới 28 ngày ghi **kết luận sớm**.

## Bình luận ghim

- `pinnedComment` trong upload.json (tab Studio tự lấy từ mục "Bình luận ghim" của gói đăng).
- Khi video **đã công khai**, tool tự đăng bình luận đó bằng tên kênh (mặc định kiểm tra mỗi 10 phút khi tool đang chạy, đổi trong Cài đặt). Bấm **Đăng bình luận** ở tab Upload nếu muốn đăng ngay. Tool không đăng trùng nếu kênh đã có bình luận đó.
- **API YouTube không có lệnh ghim**, nên sau khi đăng, tool hiện nút **Mở để ghim ↗**: trang video mở với bình luận được tô sáng, bạn bấm ⋮ → Ghim, rồi bấm **Đã ghim** trong tool. Nhắc 📌 trong Lịch đăng **mặc định tắt** (kênh nhỏ chưa có bình luận thì nhắc chỉ rối mắt): bật lại bằng ô “Nhắc ghim bình luận trong Lịch đăng” ở Cài đặt — khi bật, tool nhắc cho tới khi bạn bấm Đã ghim.
- Cần quyền phụ đề/bình luận (`youtube.force-ssl`): kênh nào chưa có, vào Cài đặt bấm "Kết nối lại". Mỗi bình luận ~52 unit quota.

## Thay thumbnail cho video đã đăng

Sửa / làm lại thumbnail trên máy (giữ đúng tên file trong upload.json) → tab Upload tự nhận ra video nào có thumbnail **khác bản đang dùng trên YouTube** (file sửa sau khi up, hoặc lần đặt trước bị lỗi). Thanh xanh trên đầu có nút thay theo từng kênh (vd *Learn Japanese with Nam (6)*), từng video có nút *Thay thumbnail*. Mỗi video 50 unit. Kênh chưa xác minh số điện thoại thì YouTube từ chối - xác minh tại youtube.com/verify rồi bấm lại.

## Video lỗi đã tự up lại

Thông báo 🔴 *"Video không còn trên kênh / YouTube xử lý thất bại"* ở Lịch đăng có thêm:

- **Đã up lại tay**: bạn đã up lại trong Studio → tool tìm video mới trên kênh theo tiêu đề và gắn vào tập (file kết quả cũ đổi tên thành `upload.result.<ngày>.json`). Không chắc video nào thì tool hiện danh sách để chọn, hoặc dán link.
- **Ẩn**: tắt thông báo cho video lỗi đó mà không đổi gì.

## Phụ đề CC ở phía trên video

Kênh có phụ đề cứng ở dưới (Hán tự / kanji + pinyin) thì phụ đề CC của YouTube sẽ che mất. Bật **CC lên trên** ở studio (tab Studio, mặc định bật cho Anna, Nam, Chinese Glow) hoặc ghi `"captionsTop": true` trong upload.json:

- Khi upload, tool tự đổi file `.srt` sang WebVTT có `line:0%` (YouTube giữ vị trí này; `.srt` thì không có vị trí). File `.srt` gốc giữ nguyên.
- Video **đã đăng**: tab Upload có dòng *"Đưa N phụ đề lên trên"* ở từng video và nút **Đưa phụ đề lên trên cho tất cả**. Tool thay nội dung các track phụ đề đang có (không tạo track trùng) và thêm thứ tiếng còn thiếu. Mỗi thứ tiếng ~450 unit → 10 thứ tiếng ~4.550 unit/video, khoảng 2 video/ngày; hết quota tool dừng, mai bấm tiếp.
- **Làm tay, 0 quota:** bấm *Tạo file .vtt để up tay* (từng video) hoặc *Tạo file .vtt cho tất cả* → tool ghi file vào `<thư mục tập>/cc-tren/`. Trong Studio: Phụ đề → mỗi ngôn ngữ *Chỉnh sửa* → ⋮ → *Tải tệp lên* → *Có định thời gian* → chọn file cùng tên → Xuất bản. Xong bấm *Đã up tay xong* để tool thôi nhắc.
- Màn xem trước trong YouTube Studio vẫn hiện phụ đề ở dưới - xem trên trang video thật mới thấy ở trên. Người xem vẫn tự kéo phụ đề đi chỗ khác được.

## Short → video dài (liên kết)

YouTube **không cho API gắn "Video liên quan"** của Shorts, nên tool làm mọi thứ còn lại:

- Ở tab Upload, mỗi Short (có `#shorts`, hoặc thuộc studio POV / Phát minh / Invent / Flag Frenzy) có dòng **🔗 Video dài liên kết → Chọn video dài**: chọn video trên kênh, một tập dài **chưa upload** trên máy, hoặc dán link. Cũng có thể ghi sẵn `"relatedVideo": "<ID hoặc link>"` trong upload.json.
- Khi cả Short và video dài đã lên kênh, tool tự thêm dòng `▶ Xem bản đầy đủ: https://youtu.be/…` vào **đầu mô tả** Short (~51 unit) và vào **bình luận ghim**. Nếu chọn tập dài chưa lên kênh, bình luận chờ tối đa 2 ngày để có link. Đổi video khác thì dòng link cũ được thay.
- Sau đó bấm **Gắn video liên quan ↗** (mở trang sửa Short trong Studio → mục "Video liên quan" → chọn → Lưu) rồi bấm **Đã gắn**. Trang Lịch đăng nhắc 🔗 trong 14 ngày cho tới khi bạn bấm Đã gắn.

## Lịch đăng (tab “Lịch đăng”)

- **Hôm nay**: việc cần làm, xếp theo mức gấp:
  - ⏰ tập có lịch trong upload.json đã qua giờ mà chưa upload
  - ⬆️ tập có lịch hôm nay / ngày mai cần upload trước giờ đăng
  - 🎬 tập có lịch sắp tới mà chưa dựng video
  - 📅 kênh tới lượt đăng: đã qua “lần đăng cuối + nhịp thường” mà chưa có lịch nào. Tool gợi ý tập đã sẵn sàng.
  - ✅ video đã hẹn giờ trên YouTube sẽ tự lên hôm nay (chỉ để biết)
  - ⚠️ upload.json ghi kênh chưa kết nối (hoặc thiếu `channel`): file đó đang bị ẩn khỏi tab Upload nên video không lên lịch và không upload được. Sửa `channel` trong file cho đúng alias / ID / tên kênh, hoặc đặt alias đó cho kênh trong Cài đặt; bấm **Tab Upload** để xem các tập đang ẩn.
- **Nhịp đăng từng kênh**: nhịp thường là khoảng cách trung vị giữa 10 video công khai gần nhất. Bảng có lần đăng cuối, lịch tiếp theo, số tập sẵn sàng / chờ dựng.
- **Lịch 7 / 14 / 30 ngày**: mỗi kênh một hàng. Ô xanh lá là đã đăng, xanh dương là đã hẹn trên YouTube, vàng là kế hoạch trong upload.json, viền đứt là kế hoạch chưa dựng video.
- Số việc hôm nay hiện trên menu **Lịch đăng**.

## Soát video trước khi upload (QC)

- Tab **Upload** → **Soát video** (từng tập) hoặc **Soát N video chưa soát**. Chạy ngầm từng video một, không tốn quota.
- Bắt: cảnh lặp, đứng hình, màn hình đen, khoảng im lặng, âm lượng lệch, video ngắn hơn mức của kênh, thumbnail tối / kém tương phản.
- **Cần sửa** → bị chặn upload, trừ khi bấm **Vẫn upload**. Video chưa soát vẫn upload tay được.
- Tự upload (`autoUpload`) luôn soát trước; chỉ upload tập đạt hoặc chỉ có cảnh báo.
- Dựng lại video hay đổi thumbnail thì phải soát lại. Chỉnh mức từng kênh trong `qc/cau-hinh.json`. Dùng riêng: kéo thả video vào `qc/SOAT-VIDEO.bat`.

## Upload bằng upload.json

Trong thư mục của mỗi tập (thư mục có file video), tạo file `upload.json` (mẫu: `upload.example.json`):

```json
{
  "channel": "pov",
  "video": "final.mp4",
  "title": "Tiêu đề video",
  "descriptionFile": "mo-ta.txt",
  "tags": ["tag 1", "tag 2"],
  "thumbnail": "thumbnail.jpg",
  "privacy": "private",
  "publishAt": "2026-12-12 19:00",
  "language": "vi",
  "categoryId": "24",
  "syntheticMedia": true
}
```

| Trường | Ý nghĩa |
|---|---|
| `channel` | alias / ID kênh `UC…` / tên kênh |
| `video` | file video (bỏ trống nếu thư mục chỉ có 1 video) |
| `title` hoặc `titleFile` | tối đa 100 ký tự, không có `<` `>` |
| `description` hoặc `descriptionFile` | tối đa 5000 byte |
| `tags` | mảng hoặc chuỗi cách nhau dấu phẩy (tổng ≤ 500 ký tự) |
| `thumbnail` | jpg/png ≤ 2MB (kênh phải xác minh số điện thoại) |
| `privacy` | `private` / `unlisted` / `public` |
| `publishAt` | hẹn giờ công khai, mặc định giờ Việt Nam; video để private đến giờ đó. Nếu giờ hẹn đã qua (hoặc còn dưới 15 phút), tập hiện **Trễ giờ hẹn** và nút **Upload ngay**: upload xong công khai luôn, bỏ giờ hẹn |
| `playlist` / `playlistName` | ID playlist `PL…`, hoặc tên playlist đã có trên kênh |
| `audioLanguage` | ngôn ngữ âm thanh nếu khác ngôn ngữ tiêu đề (vd `zh-Hans`) |
| `captionsTop` | `true`: phụ đề CC hiện ở phía trên video (không che phụ đề cứng) |
| `relatedVideo` | Short: ID hoặc link video dài để tự chèn link vào mô tả + bình luận và nhắc gắn "Video liên quan" |
| `pinnedComment` | chỉ để nhắc: API không ghim được bình luận, bạn tự đăng và ghim |
| `categoryId` | 1 Phim & hoạt hình, 22 Con người & blog, 24 Giải trí, 27 Giáo dục, 28 Khoa học & công nghệ |
| `language` | `vi`, `en`, `ja`, `ko`, `zh-Hans`… |
| `madeForKids` | `true` nếu nội dung cho trẻ em |
| `syntheticMedia` | `true` nếu có nội dung AI giống thật (khai báo của YouTube) |
| `captions` | `[{"file":"sub.en.srt","language":"en","name":"English"}]` - mỗi file tốn 400 unit quota |
| `autoUpload` | `true` để tool tự upload khi bật “Tự upload” trong Cài đặt |

Tab **Upload** cũng đối chiếu với video trên kênh theo cùng quy tắc như tab Studio. Job nào đã có trên kênh hiện **Đã có trên kênh** và không upload được. Bấm **Đánh dấu xong** (hoặc *Đánh dấu N video đã có trên kênh là xong*) thì tool ghi `upload.result.json` cạnh video để lần sau khỏi đối chiếu lại. Bấm **Không phải** nếu tool khớp nhầm. Upload.json tạo từ tab Studio tự dùng kênh bạn đã chọn cho studio, kể cả khi alias kênh khác alias gợi ý.

Vào tab **Upload** → **Quét lại** → bấm **Upload** từng tập hoặc chọn nhiều tập rồi bấm **Upload đã chọn**. Upload xong, tool ghi `upload.result.json` (link video) cạnh file video nên sẽ không upload trùng. Rớt mạng giữa chừng thì bấm Upload lại, tool chạy tiếp từ chỗ dừng.

Dải chip **Kênh** ở tab Upload luôn liệt kê mọi kênh đã kết nối, kể cả kênh đang có 0 tập trong bộ lọc đang xem (số trong ngoặc là số tập của kênh trong bộ lọc đó). Bấm vào kênh 0 tập sẽ hiện lý do: còn bao nhiêu tập đã lên kênh / đang ẩn / chưa có upload.json — nên một kênh mới chưa đăng gì vẫn nhìn thấy trong danh sách thay vì biến mất.

**Video YouTube báo lỗi sau khi upload.** API upload trả 200 ngay khi nhận file, nhưng YouTube xử lý tiếp: video có thể bị đánh lỗi (*video quá dài* khi kênh chưa xác minh, codec hỏng, bị từ chối vì bản quyền…) hoặc chính bạn xoá nó trong Studio. Tool đọc lại trạng thái thật (`videos.list`) khi quét (mỗi video 10 phút một lần) và có chip **Kiểm tra lỗi YouTube** trong tab Upload để kiểm ngay (1 unit cho mỗi 50 video):

- Video lỗi / bị xoá hiện dòng đỏ “🔴 YouTube báo: …” trong mục **Đã lên kênh**, đồng thời thành việc gấp trong **Lịch đăng**.
- Bấm **Upload lại** ở video đó (hoặc ở việc trong Lịch đăng): tool đổi tên `upload.result.json` cũ thành `upload.result.<thời gian>.json` để còn tra cứu, bỏ đánh dấu “đã xong” rồi upload lại thành **một video mới**. Video cũ còn trên kênh thì xoá trong Studio trước, nếu không sẽ có 2 video trùng nội dung. Mỗi lần upload lại tốn ~1600 unit quota.

Thư mục được quét mặc định: `D:\Youtube` (sửa trong Cài đặt).

## Giới hạn cần biết

- **Project chưa audit → video bị khoá riêng tư.** Mọi video upload qua API của project chưa được YouTube duyệt đều bị đặt riêng tư, kể cả khi ghi `public` / `publishAt`. Muốn đăng công khai hoặc hẹn giờ thật thì nộp form *YouTube API Services – Audit and Quota Extension*. Trước khi nộp cần thêm trang chủ + privacy policy ở Google Cloud → Google Auth Platform → Branding.
- **Quota** (theo project, dùng chung cho mọi kênh): 100 lượt upload/ngày + 10.000 unit/ngày cho các API khác. Quota reset vào 0h giờ Mỹ (khoảng 14–15h giờ Việt Nam).
- YouTube vẫn có giới hạn số video upload/ngày riêng của từng kênh.

## Cấu trúc

```
yt-manager/
  START.bat               chạy tool
  server.js, lib/         máy chủ (OAuth, số liệu, upload)
  web/dist/               giao diện đã build
  web/src/                mã React (sửa rồi chạy: cd web && npm install && npm run build)
  config.json             cài đặt (tự tạo)
  data/                   token, số liệu, nhật ký upload (tự tạo)
  client_secret_*.json    OAuth client của bạn
```

Google Cloud project: `crown-clothing-60347` (YouTube Data API v3 + YouTube Analytics API, OAuth client Desktop “YouTube Manager Desktop”).

## Đa nền tảng: Facebook, Instagram, TikTok, Bluesky, Threads (tab “Đa nền tảng”)

Đăng chính các video trong tab Upload lên Facebook Page (Reels hoặc video thường), Instagram (Reels) và TikTok. Có thể đăng từng video (sửa chữ riêng cho từng nơi) hoặc tick nhiều video rồi bấm **Đăng lên mọi nền tảng** (cùng giờ YouTube).

**Chuẩn bị (1 lần):**
1. Tạo Facebook Page cho kênh; tạo Instagram, chuyển sang tài khoản Professional (Creator/Business) và liên kết với Page (Instagram → Settings → Accounts Center).
2. **Meta:** vào developers.facebook.com → *Create app* (loại Business) → thêm *Facebook Login for Business*. Ở *Valid OAuth Redirect URIs* dán địa chỉ tool hiện trong *Cài đặt khoá API* (`http://localhost:5177/social/meta/callback`). Chép App ID + App Secret vào tool. App để chế độ Development là đủ cho tài khoản của chính bạn (bạn là admin app).
3. **TikTok:** vào developers.tiktok.com → tạo app → thêm *Login Kit* (Redirect URI `http://localhost:5177/social/tiktok/callback`) và *Content Posting API* (bật *Direct Post* nếu muốn đăng thẳng). Chép Client key + secret vào tool.
4. Bấm **Kết nối Facebook / Instagram** và **Kết nối TikTok**, rồi ở bảng *Kênh YouTube → tài khoản đăng kèm* chọn Page / Instagram / TikTok cho từng kênh.

**TikTok khi app chưa được duyệt (audit):** chọn *Vào hộp thư* - video vào hộp thư TikTok trên điện thoại, bạn mở app bấm Đăng (dán caption đã bấm *Chép*). *Đăng thẳng* khi chưa duyệt luôn bị TikTok để riêng tư và không tự công khai sau khi duyệt. Duyệt xong tick *App đã qua kiểm duyệt*.

**Hẹn giờ:** Facebook hẹn thẳng trên Facebook (tắt máy vẫn đăng). Instagram / TikTok không có hẹn giờ qua API nên tool đăng khi tới giờ - **tool phải đang mở** (bài quá giờ sẽ đăng ngay khi mở lại tool).

**Chữ và file riêng cho mạng xã hội:** tool tự soạn từ tiêu đề + mô tả YouTube (bỏ dòng chương, link, "Subscribe", gom hashtag). Muốn tự viết hoặc dùng bản video không có lời kêu gọi đăng ký kênh YouTube, thêm vào upload.json:

```json
"social": {
  "video": "short-khong-cta.mp4",
  "caption": "chữ chung cho mọi nơi",
  "tiktok": { "caption": "..." },
  "instagram": { "caption": "..." },
  "facebook": { "caption": "...", "title": "...", "kind": "reel" }
}
```

**Threads:** đăng **bài chữ + link YouTube** (Threads tự hiện khung xem trước có thumbnail), chỉ đăng khi video YouTube đã công khai (chưa tới giờ thì tool tự hẹn lại). Cài đặt 1 lần:
1. developers.facebook.com → *Create app* → use case **Access the Threads API** (app riêng, khác app Facebook/Instagram). Trong use case: thêm quyền `threads_content_publish`; ở *Settings* điền **Redirect Callback URLs** = `https://localhost/threads-callback` (ô Uninstall / Delete callback điền cùng địa chỉ đó).
2. *App roles → Roles → Add People → Threads Tester* → nhập tài khoản Threads của kênh; mở Threads trên điện thoại/web → *Settings → Account → Website permissions → Invites* → chấp nhận.
3. Chép **Threads App ID** + **Threads App secret** (App settings → Basic) vào tab Đa nền tảng → *Lưu khoá Threads*.
4. Bấm *Mở trang đăng nhập Threads* → đăng nhập → *Cho phép*. Trình duyệt báo "không kết nối được localhost" là bình thường: chép cả địa chỉ trên thanh địa chỉ (`https://localhost/threads-callback?code=...`) dán vào ô bước 2 → *Hoàn tất*. Token sống 60 ngày, tool tự làm mới mỗi lần đăng.

Chữ Threads mặc định: tiêu đề + đoạn đầu mô tả (tối đa 500 ký tự, link YouTube tự thêm cuối) + 1 chủ đề (hashtag đầu tiên, sửa được). Chữ riêng: `"social": { "threads": { "caption": "...", "topic": "LearnChinese" } }`.

**Bluesky:** không cần tạo app. Trong Bluesky vào *Settings → Privacy and security → App passwords → Add App Password*, chép mật khẩu dạng `xxxx-xxxx-xxxx-xxxx`, rồi ở tab Đa nền tảng nhập handle (vd `learnjapanese.bsky.social`) + App password → *Kết nối Bluesky* (không dùng mật khẩu chính; muốn thu hồi thì xoá App password đó trong Bluesky). Gắn tài khoản cho kênh ở cột *Bluesky*. Bài Bluesky gồm video + chữ ngắn (tối đa 300 ký tự: tiêu đề + 3 hashtag, link và hashtag bấm được) + **phụ đề VTT của mọi thứ tiếng trong tập** (tối đa 20 file, mỗi file 20 KB). Không có hẹn giờ qua API nên tool đăng khi tới giờ (tool phải đang mở). Chữ riêng: `"social": { "bluesky": { "caption": "..." } }`.

**Video dài và giới hạn độ dài:** trước khi đăng, tool đọc độ dài / khung hình / dung lượng của file và báo ngay ở từng nền tảng (✗ = sẽ bị từ chối nên không cho chọn, ⚠ = vẫn đăng được nhưng nên biết):

| Nơi đăng | Nhận |
|---|---|
| Facebook Reel | 3 giây – 90 giây |
| Facebook video thường | video dài được (Meta có thể từ chối trên 40 phút), tối đa 10 GB - tải chia nhỏ, rớt mạng tự gửi tiếp |
| Instagram Reels | 3 giây – 15 phút, tối đa 300 MB (trên 90 giây không hiện ở mục Reels) |
| Bluesky | tối đa 10 phút, 300 MB |
| TikTok | 3 giây – mức tối đa của tài khoản (thường 3–10 phút; tool tự học từ TikTok khi Đăng thẳng), tối đa 4 GB |

Video dài: đăng Facebook dạng *Video thường*; Instagram / TikTok nên đăng Short hoặc bản cắt dọc (`"social": { "video": "ban-cat.mp4" }`). Facebook video dùng Resumable Upload (cần App ID + đã kết nối Facebook); token đăng nhập Facebook hết hạn sau ~60 ngày thì bấm Kết nối lại.

Giới hạn qua API: Instagram 50 bài / 24 giờ, Facebook Reels 30 bài / 24 giờ. Token lưu ở `data/social.json` - không chia sẻ thư mục `data`.
