"""
Адаптер системного буфера обмена для Export Studio.

Изолирует платформозависимый код Win32 API (win32clipboard / ctypes)
от движка рендеринга StudioRenderer.
"""

from __future__ import annotations
import io
from typing import Protocol, runtime_checkable

from PIL import Image


@runtime_checkable
class ClipboardAdapter(Protocol):
    """Интерфейс адаптера для копирования растрового изображения в буфер обмена."""

    def copy_image(self, image: Image.Image) -> bool:
        """Копирует изображение в буфер обмена и возвращает статус успеха."""
        ...


class Win32ClipboardAdapter:
    """Адаптер буфера обмена Windows (формат DIB через win32clipboard или ctypes)."""

    @staticmethod
    def _image_to_dib_bytes(image: Image.Image) -> bytes:
        """Конвертирует RGBA/RGB изображение в DIB-байты (BMP без 14-байтного заголовка)."""
        output = io.BytesIO()
        if image.mode == "RGBA":
            rgb_img = Image.new("RGB", image.size, (255, 255, 255))
            rgb_img.paste(image, mask=image.split()[3])
        else:
            rgb_img = image.convert("RGB")
        rgb_img.save(output, "BMP")
        data = output.getvalue()[14:]
        output.close()
        return data

    def copy_image(self, image: Image.Image) -> bool:
        """Копирует изображение в буфер обмена Windows."""
        data = self._image_to_dib_bytes(image)

        try:
            import win32clipboard  # type: ignore

            win32clipboard.OpenClipboard()
            try:
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardData(win32clipboard.CF_DIB, data)
            finally:
                win32clipboard.CloseClipboard()
            return True
        except ImportError:
            try:
                import ctypes
                from ctypes import wintypes

                user32 = ctypes.windll.user32
                kernel32 = ctypes.windll.kernel32
                cf_dib = 8
                gmem_moveable = 0x0002

                kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
                kernel32.GlobalAlloc.restype = ctypes.c_void_p
                kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
                kernel32.GlobalLock.restype = ctypes.c_void_p
                kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
                kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
                user32.OpenClipboard.argtypes = [wintypes.HWND]
                user32.OpenClipboard.restype = wintypes.BOOL
                user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
                user32.SetClipboardData.restype = ctypes.c_void_p

                if not user32.OpenClipboard(None):
                    return False

                h_mem = None
                try:
                    user32.EmptyClipboard()
                    h_mem = kernel32.GlobalAlloc(gmem_moveable, len(data))
                    if not h_mem:
                        return False
                    p_mem = kernel32.GlobalLock(h_mem)
                    if not p_mem:
                        kernel32.GlobalFree(h_mem)
                        return False
                    try:
                        ctypes.memmove(p_mem, data, len(data))
                    finally:
                        kernel32.GlobalUnlock(h_mem)
                    if not user32.SetClipboardData(cf_dib, h_mem):
                        kernel32.GlobalFree(h_mem)
                        return False
                    return True
                finally:
                    user32.CloseClipboard()
            except Exception as exc:
                print(f"[ExportStudio] Ошибка копирования в буфер обмена: {exc}")
                return False
