"""Multi-format file text extraction service.

Supports: .txt, .md, .pdf, .docx, .png, .jpg, .jpeg, .bmp, .gif
"""

from pathlib import Path

from loguru import logger

from app.config import config


class FileExtractionService:
    """Extract text content from various file formats."""

    # Supported text-based extensions (read directly)
    TEXT_EXTENSIONS = {".txt", ".md", ".markdown"}
    # PDF extension
    PDF_EXTENSIONS = {".pdf"}
    # Word extension
    DOCX_EXTENSIONS = {".docx"}
    # Image extensions (OCR via vision model)
    IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".gif"}

    ALL_SUPPORTED = TEXT_EXTENSIONS | PDF_EXTENSIONS | DOCX_EXTENSIONS | IMAGE_EXTENSIONS

    def extract_text(self, file_path: str) -> str:
        """Extract text from a file based on its extension.

        Args:
            file_path: Path to the file.

        Returns:
            Extracted text content.

        Raises:
            ValueError: If file type is not supported.
            RuntimeError: If extraction fails.
        """
        path = Path(file_path)
        ext = path.suffix.lower()

        if ext in self.TEXT_EXTENSIONS:
            return self._extract_text_file(path)
        elif ext in self.PDF_EXTENSIONS:
            return self._extract_pdf(path)
        elif ext in self.DOCX_EXTENSIONS:
            return self._extract_docx(path)
        elif ext in self.IMAGE_EXTENSIONS:
            return self._extract_image_ocr(path)
        else:
            raise ValueError(f"Unsupported file type: {ext}")

    @staticmethod
    def _extract_text_file(path: Path) -> str:
        """Read plain text / markdown files."""
        try:
            return path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            # Fallback to latin-1 for files with mixed encodings
            return path.read_text(encoding="latin-1")

    @staticmethod
    def _extract_pdf(path: Path) -> str:
        """Extract text from PDF using PyMuPDF (fitz)."""
        try:
            import fitz  # PyMuPDF
        except ImportError:
            raise RuntimeError(
                "PyMuPDF is required for PDF extraction. "
                "Install it with: pip install PyMuPDF>=1.24.0"
            )

        try:
            with fitz.open(str(path)) as doc:
                text_parts = []
                for page_num in range(len(doc)):
                    page = doc[page_num]
                    page_text = page.get_text()
                    if page_text.strip():
                        text_parts.append(page_text)

            if not text_parts:
                logger.warning(f"PDF file produced no text: {path}")
                return ""

            return "\n\n".join(text_parts)
        except Exception as e:
            raise RuntimeError(f"PDF extraction failed: {e}") from e

    @staticmethod
    def _extract_docx(path: Path) -> str:
        """Extract text from .docx using python-docx."""
        try:
            from docx import Document
        except ImportError:
            raise RuntimeError(
                "python-docx is required for Word extraction. "
                "Install it with: pip install python-docx>=1.1.0"
            )

        try:
            doc = Document(str(path))
            paragraphs = []
            for para in doc.paragraphs:
                text = para.text.strip()
                if text:
                    paragraphs.append(text)

            if not paragraphs:
                logger.warning(f"Word file produced no text: {path}")
                return ""

            return "\n\n".join(paragraphs)
        except Exception as e:
            raise RuntimeError(f"Word extraction failed: {e}") from e

    def _extract_image_ocr(self, path: Path) -> str:
        """Extract text from images using DashScope vision model (OCR)."""
        import base64
        import httpx

        try:
            # Read image and encode to base64
            image_data = path.read_bytes()
            b64_image = base64.b64encode(image_data).decode("utf-8")

            ext = path.suffix.lower()
            mime_map = {
                ".png": "image/png",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".bmp": "image/bmp",
                ".gif": "image/gif",
            }
            mime_type = mime_map.get(ext, "image/png")

            # Use DashScope OpenAI-compatible vision API
            api_base = config.dashscope_api_base or "https://dashscope.aliyuncs.com/compatible-mode/v1"
            url = f"{api_base}/chat/completions"

            payload = {
                "model": config.dashscope_vision_model,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image_url",
                                "image_url": {
                                    "url": f"data:{mime_type};base64,{b64_image}"
                                },
                            },
                            {
                                "type": "text",
                                "text": "请提取这张图片中的所有文字内容，直接返回文字，不要添加额外说明。",
                            },
                        ],
                    }
                ],
                "max_tokens": 4096,
            }

            headers = {
                "Authorization": f"Bearer {config.dashscope_api_key}",
                "Content-Type": "application/json",
            }

            with httpx.Client(timeout=60) as client:
                response = client.post(url, json=payload, headers=headers)
                response.raise_for_status()

            result = response.json()
            content = result["choices"][0]["message"]["content"]

            if not content or not content.strip():
                logger.warning(f"Image OCR produced no text: {path}")
                return ""

            logger.info(f"Image OCR extracted {len(content)} chars from {path.name}")
            return content.strip()

        except Exception as e:
            raise RuntimeError(f"Image OCR extraction failed: {e}") from e


# Global singleton
file_extraction_service = FileExtractionService()
