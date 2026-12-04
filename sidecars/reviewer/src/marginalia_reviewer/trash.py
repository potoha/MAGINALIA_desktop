"""Soft delete ("trash") rules shared by the database layer and the API.

Nothing here touches the database. It holds the SQL visibility fragments that every
annotation/page query must apply, the Japanese messages, and the error type.

Model: ``deleted_at_ms`` is a nullable mark on imports, pages and annotations. A page is
*live* when neither it nor its import is marked; an annotation is *live* when neither it nor
its page/import is marked. Deleting a parent never rewrites its children, so restoring a parent
cannot resurrect a child that was deleted on its own earlier.
"""
from __future__ import annotations

TRASH_KINDS = ("annotation", "page", "import")

MSG_NOT_FOUND = "削除する項目が見つかりません"
MSG_NOT_IN_TRASH = "ゴミ箱にない項目は完全に削除できません"
MSG_NOT_TRASHED = "この項目はゴミ箱にありません"
MSG_APPROVED_CONFIRM = (
    "承認済みの引用を含みます。削除するには確認が必要です。"
    "すでにShelfへ同期した内容は、ここで削除してもShelfからは消えません"
)
MSG_MERGE_SOURCE = "結合元は結合を解除してから削除してください"
MSG_MERGE_INVOLVED = "結合された引用を含むため削除できません。先に結合を解除してください"
MSG_MERGE_SOURCE_PURGE = "結合元として使われている引用は完全に削除できません"
MSG_RUNNING = "文字認識中のため削除できません。完了してからもう一度お試しください"
MSG_PARENT_TRASHED = "このページまたは取り込みがゴミ箱にあります。先にそちらを元に戻してください"
MSG_SHELF_NOTICE = "すでにShelfへ同期した内容はShelfから削除されません。"


class TrashError(Exception):
    """A trash request that cannot be honoured; carries an HTTP status and a Japanese message."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def live_page_sql(alias: str) -> str:
    """SQL boolean: the page row ``alias`` and its import are not in the trash."""
    return (
        f"({alias}.deleted_at_ms IS NULL AND NOT EXISTS ("
        f"SELECT 1 FROM books _tb JOIN imports _ti ON _ti.id=_tb.import_id "
        f"WHERE _tb.id={alias}.book_id AND _ti.deleted_at_ms IS NOT NULL))"
    )


def live_annotation_sql(alias: str) -> str:
    """SQL boolean: the annotation row ``alias`` and its page/import are not in the trash."""
    return (
        f"({alias}.deleted_at_ms IS NULL AND EXISTS ("
        f"SELECT 1 FROM pages _ap WHERE _ap.id={alias}.page_id AND {live_page_sql('_ap')}))"
    )
