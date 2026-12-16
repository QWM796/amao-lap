# Amao Lap Counter · 阿茂研发人脸计圈

A fully client-side, browser-based lap counter for school PE classes. Mount one
phone at the finish line, and the app recognises students' faces and counts
their laps automatically — no server, no app install, no additional hardware.

一个纯前端的网页版人脸计圈工具，面向中学体育课与校运会。只需一部手机架在
终点线，学生跑过时自动识别并计圈，无需服务器、无需装 App、无需额外硬件。

## Why

Manual lap counting at school sports meets is error-prone: a class of 30+ students
running multiple laps is hard to track by hand, and using a stopwatch per student
is impractical. Commercial timing systems cost thousands and need special
hardware. This project gives a teacher a working solution with a single phone.

传统校运会人工计圈容易出错：三十多个学生同时跑，靠肉眼和纸笔几乎不可能准确
记录每人圈数。专业计时系统动辄上万且需要专用硬件，普通学校用不起。这个项目
让老师用一部手机就能完成。

## Features

- **Roster import** — paste four columns from Excel (student ID, class, name, gender)
- **Face enrollment** — capture one photo per student, with a live framing guide and
  duplicate detection to avoid assigning the same face to two students
- **Automatic lap counting** — face detection and recognition in the browser using
  face-api.js (TinyFaceDetector + FaceLandmark68 + FaceRecognition), with multi-frame
  voting to reject false positives
- **Anti-double-count** — a cooldown window prevents the same student being counted
  twice on consecutive frames
- **Manual correction** — add or remove laps by hand when the camera misses someone
- **Ranking table** — live standings with lap count and elapsed time
- **CSV export** — download results for further processing
- **Offline capable after first load** — all data stays in the browser's localStorage,
  nothing is uploaded to any server
- **Retake flow** — search a student by name or by the last digits of the student ID,
  confirm identity, then re-capture

## Tech stack

- Plain HTML / CSS / JavaScript, no build step, no framework
- [face-api.js](https://github.com/justadudewhohacks/face-api.js) for face detection
  and 128-d face recognition
- Model weights bundled locally under `models/` — the app does not call any external
  inference API
- `localStorage` for persistence

## Getting started

The site is fully static. Serve the folder with any static file server:

```bash
python -m http.server 8080
```

Then open `http://localhost:8080` on the phone that will be mounted at the finish
line. Camera access requires a secure context (`https://` or `localhost`).

### Usage

1. **名单 (Roster)** — paste student data, or type it line by line
2. **拍脸 (Enroll)** — point the camera at each student, wait for the guide to turn
   green, then shoot. Repeat for the whole class.
3. **计圈 (Count)** — set the target lap count and cooldown, mount the phone at the
   finish line, start counting
4. **数据 (Data)** — review the ranking table and export CSV

## Privacy

Student data — names, student IDs, and face descriptors — never leaves the device.
Everything is stored in the browser's `localStorage` on the phone that runs the app.
Clearing browser data removes it, so export a CSV backup after each session.

## License

MIT — see [LICENSE](LICENSE).

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).