# Feature Specification: Workdesk と子 Project を 1 つの保存先にバックアップする

**Feature Branch**: `claude/project-thread-izwm95`

**Created**: 2026-12-29

**Status**: Approved（PO がカードで承認、2026-12-29。終了時にも送ることを選択）

**Input**: PO の発言（2026-12-29）

- 「project table のバックアップのオプションで任意に子 project を全部 BU するようにできるようにしてください」
- 「researchtable はひとつの大きなレポジトリとして子のプロジェクトを含みます。もし子のプロジェクトを独立したレポジトリにしたとき、自動でそこのリンクが切れるようにしてほしい」
- 「手数増える？」
- 「基本的に一度に複数のプロジェクトが編集されることはないよ」
- 「別のプロジェクトが開かれるときに push をするだけ」

Workdesk は project table・research table と呼ばれているものを指す。子 Project は Workdesk の一覧にある Project を指す。

## User Scenarios & Testing *(mandatory)*

### User Story 1 - まとめて 1 つの保存先に送る (Priority: P1)

利用者は Workdesk のバックアップで「中のプロジェクトも含める」を一度だけ選ぶ。以後は Workdesk と子 Project が 1 つの保存先にまとまって送られる。Project ごとの設定や操作は要らない。

**Why this priority**: 依頼の中心であり、これだけでも全 Project が守られる。

**Independent Test**: 子 Project が 2 つある Workdesk で選択を入れて同期し、保存先が 1 つだけで、両方の原稿が入っていることを確かめる。

**Acceptance Scenarios**:

1. **Given** 子 Project が 2 つある Workdesk、**When** 「中のプロジェクトも含める」を選んでバックアップ先を作る、**Then** 保存先は 1 つだけ作られ、Workdesk と両方の Project の原稿・メモが入る。
2. **Given** 選択が入っている Workdesk、**When** 新しい Project を作り、次に送られる、**Then** 何も設定しなくても、その Project が保存先に入る。
3. **Given** 選択を入れていない Workdesk、**When** 同期する、**Then** 今までどおり、子 Project の中身は送られない。

---

### User Story 2 - 別の Project を開いたときと、閉じるときに自動で送る (Priority: P1)

利用者は一度に 1 つの Project を書く。書き終えて別の Project を開くと、それまでの変更がひとりでに保存先へ送られる。

**Why this priority**: 送る操作を覚えておく必要がなくなる。

**Independent Test**: Project A を編集して保存し、Project B を開く。ボタンを押さずに A の変更が保存先に入ることを確かめる。

**Acceptance Scenarios**:

1. **Given** 選択が入っていて A に未送信の変更がある、**When** B を開く、**Then** B はすぐに開き、その裏で A の変更が送られる。
2. **Given** 未送信の変更がない、**When** B を開く、**Then** 新しい版は作られない。
3. **Given** 通信できない、**When** B を開く、**Then** B は普通に開き、変更は端末に残り、次に別の Project を開いたときに送られる。
4. **Given** 未送信の変更がある、**When** アプリを閉じる、**Then** 閉じる前に送られる。通信できなければ、そのまま閉じ、次の機会に送られる。

---

### User Story 3 - 独立させた Project が自動で外れる (Priority: P1)

利用者が子 Project だけの保存先を作ると、その Project は Workdesk の保存先から自動で外れる。切り離しの操作は要らない。

**Why this priority**: PO が明示した条件で、同じ Project が 2 か所に送られるのを防ぐ。

**Independent Test**: 含まれている Project に自分の保存先を作り、次に Workdesk を送る。Workdesk の最新の版からその Project が消え、端末のファイルは全部残ることを確かめる。

**Acceptance Scenarios**:

1. **Given** A が Workdesk に含まれている、**When** A だけの保存先を作り、次に Workdesk が送られる、**Then** Workdesk の最新の版に A は入らず、A は自分の保存先に入っている。
2. **Given** A の最初のバックアップがまだ届いていない、**When** Workdesk が送られる、**Then** A は Workdesk に含まれたままになる。
3. **Given** 2 台目の端末にも A がある、**When** A が外れた版を受け取る、**Then** 2 台目の A のファイルは消えず、2 台目が A を Workdesk に入れ直すこともない。

---

### User Story 4 - 別の端末へまとめて復元する (Priority: P2)

利用者は Workdesk を 1 回復元するだけで、含まれている子 Project も使える状態で戻せる。

**Why this priority**: バックアップは戻せて初めて役に立つが、送る仕組みが先に要る。

**Independent Test**: 空のフォルダに Workdesk を復元し、子 Project が一覧に出て開けることを確かめる。

**Acceptance Scenarios**:

1. **Given** 子 Project を含む保存先、**When** 別の端末で復元する、**Then** 子 Project が Workdesk の一覧に出て、そのまま開ける。

### Edge Cases

- 選択をあとから外したときは、次に送る版から子 Project が外れる。端末のファイルは消さない。
- Workdesk のフォルダの外にある Project は含められない。件数を画面で知らせる。
- 一覧にないフォルダが Workdesk の中にあっても送らない。
- 開いている文書に未保存の変更があるときは、受け取った内容で上書きしない。
- 受け取りの途中でアプリが落ちても、外れた Project のファイルは消えない。
- 2 台で別々に編集して両方が進んだときは、今までどおり自動で混ぜず、確認が必要だと知らせる。同時編集はまれなので、Project ごとの突き合わせは作らない。
- 独立する前の版は Workdesk の保存先の履歴に残る。過去の版は書き換えない。

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Workdesk のバックアップに「中のプロジェクトも含める」を用意し、初期設定はオフにしなければならない。
- **FR-002**: オンのとき、Workdesk と含まれる子 Project を、1 つの保存先にまとめて送らなければならない。子 Project ごとの保存先を作ってはならない。
- **FR-003**: オンのあとに増えた子 Project を、追加の操作なしで次の送信に含めなければならない。
- **FR-004**: オンのとき、別の Project が開かれたら、未送信の変更を自動で送らなければならない。Project を開くのを待たせてはならない。
- **FR-005**: 「今すぐ同期」と、利用者が選んだ自動送信（時間ごと・終了時）は、今までどおり使えなければならない。
- **FR-006**: オンのとき、送り方の設定が初期の「手動」のままでも、アプリを閉じるときに未送信の変更を送らなければならない。通信できないときも、終了を長く待たせてはならない。
- **FR-007**: 子 Project が自分の保存先を持ち、最初のバックアップが届いたら、次の Workdesk の送信からその Project を自動で外さなければならない。
- **FR-008**: 外れたことは、同じ Workdesk を使う別の端末にも伝わらなければならない。
- **FR-009**: 外す・設定をオフにする・外れた版を受け取る、のどれでも、端末にある Project のファイルを消してはならない。
- **FR-010**: 子 Project の図版・取り込んだ資料・端末だけの設定・秘密の情報は、その Project を単独で送るときと同じ基準で送らないようにしなければならない。
- **FR-011**: Workdesk に含まれる Project を開いているとき、画面はその Project が Workdesk のバックアップに含まれていることと、送信の状態を示さなければならない。
- **FR-012**: 復元した Workdesk の子 Project は、一覧に出て開けなければならない。
- **FR-013**: 含められない Project があるときは、理由と件数を示さなければならない。

### Key Entities

- **Workdesk のバックアップ**: 1 つの保存先と、「中のプロジェクトも含める」の選択を持つ。
- **含まれる子 Project**: Workdesk の一覧にあり、そのフォルダの中にあって、自分の保存先を持たない Project。
- **独立した子 Project**: 自分の保存先を持つ Project。Workdesk の一覧には残るが、Workdesk の保存先には入らない。

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 最初の設定で増える操作は、選択を 1 回入れることだけである。
- **SC-002**: Project を切り替えて書く通常の使い方では、送るための操作が 0 回で済む。
- **SC-003**: Project を独立させたあと、Workdesk から外すための追加の操作は 0 回である。
- **SC-004**: 独立・設定の変更・受け取り・中断のすべての確認で、端末から失われるファイルは 0 件である。
- **SC-005**: 別の端末では、1 回の復元で、含まれるすべての Project を開ける。

## Assumptions

- 自動送信のきっかけ（FR-004・FR-006）は、「中のプロジェクトも含める」がオンの Workdesk だけに付ける。独立した Project は、その Project の送り方の設定に従う。
- 切り替えではない操作（同じ Project の中で文書を開く、Workdesk の画面に戻る）では送らない。アプリを起動して最初に Project を開いたときは、前回の未送信分があれば送る。
- いったん独立した Project を Workdesk に戻す操作は、今回は作らない。
- 対象は 0.3.0 とする。Workdesk と Project が別々に管理されること自体は変えず、バックアップの単位だけを変える。
- 以前の計画書にある「Workdesk は子 Project の中身を持たない」は、バックアップについては今回の PO の指示で置き換わる。
