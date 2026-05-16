from pathlib import Path

import pytest

from app.config import config
from app.services.vector_embedding_service import LazyDashScopeEmbeddings
from app.services.vector_index_service import VectorIndexService


def test_index_directory_rejects_paths_outside_allowed_roots(tmp_path, monkeypatch):
    allowed_root = tmp_path / "uploads"
    allowed_root.mkdir()
    blocked_root = tmp_path / "blocked"
    blocked_root.mkdir()

    monkeypatch.setattr(config, "upload_dir", str(allowed_root))
    monkeypatch.setattr(config, "allowed_index_roots", [str(allowed_root)])

    with pytest.raises(ValueError, match="outside allowed index roots"):
        VectorIndexService._resolve_allowed_directory(str(blocked_root))


def test_index_directory_allows_configured_root_and_children(tmp_path, monkeypatch):
    allowed_root = tmp_path / "uploads"
    child = allowed_root / "tenant-a"
    child.mkdir(parents=True)

    monkeypatch.setattr(config, "upload_dir", str(allowed_root))
    monkeypatch.setattr(config, "allowed_index_roots", [str(allowed_root)])

    assert VectorIndexService._resolve_allowed_directory(str(child)) == child.resolve()


def test_lazy_embeddings_do_not_require_api_key_until_used(monkeypatch):
    monkeypatch.setattr(config, "dashscope_api_key", "")

    service = LazyDashScopeEmbeddings()

    assert service._instance is None
