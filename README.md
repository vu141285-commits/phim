# CineGit — Server Xem Phim Cùng Thư Mục & Git

Server Node.js + Express + React phát trực tiếp các file phim nằm **cùng thư mục** với mã nguồn (hoặc trong thư mục con), hỗ trợ **HTTP Range 206** để tua mượt mà, tự động nhận phụ đề `.srt` / `.vtt` và ảnh poster cùng tên.

## Cách dùng nhanh

1. Chép các file phim (`.mp4`, `.webm`, `.mkv`, `.mov`, `.m4v`) và phụ đề (`.srt`, `.vtt`) vào **cùng thư mục** với `server.ts` (hoặc tạo thư mục con `movies/`).
2. Cài đặt và chạy server:

```bash
npm install
npm run build
npm start
```

Server chạy tại `http://localhost:3000`. Bạn cũng có thể chỉ định thư mục phim khác qua biến môi trường `MOVIES_DIR=/duong/dan/thu/muc/phim`.

## Đẩy lên Git / GitHub

Nếu file phim nhỏ (< 100 MB), có thể `git add .` và `git push` trực tiếp. Nếu file phim lớn, dùng Git LFS:

```bash
git lfs install
git lfs track "*.mp4" "*.mkv" "*.mov" "*.webm"
git add .gitattributes .
git commit -m "Them server xem phim va file phim"
git push
```

Ngoài ra, ngay trong giao diện web bạn có thể mở tab **GitHub Repo** để nhập `owner/repo` và phát trực tiếp video từ bất kỳ kho GitHub công khai nào.
https://cinegit.ai.studio/
