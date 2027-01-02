# Quickstart: checking the feature

Use fictional data only: `tests/magicap_testdata.py` (`write_all`) makes the `.magicap` files. Never commit real book photos.

1. Start the app with natural. Open a manuscript, type a word without saving, scroll.
2. Press 引用の確認. No second window appears. Drop all test files at once with the check on. Expect the count to rise without further clicks.
3. Go back to 原稿 while it runs. The typed word, caret and scroll are as before; the status bar shows the count.
4. Press 止める, quit, start again: nothing starts. Press まとめて文字を読み取る: the rest is read.
5. Quit while it runs, start again: it goes on by itself.
6. Correct and approve one quotation; find it in 本棚.
7. Turn デバッグ機能を表示する on and off; compare with FR-019.
8. Repeat 2 with the check off, with one broken file, and with the OCR component missing.

**Windows, real exe (Product Owner)**: time one page with bands before and after, and compare the text. Record PASS / FAIL / NOT VERIFIED.
