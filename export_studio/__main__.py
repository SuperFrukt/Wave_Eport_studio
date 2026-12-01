"""
Точка входа для автономного запуска Export Studio:
1. Как модуль: python -m export_studio
2. Напрямую по файлу: python export_studio/__main__.py
"""

import os
import sys

# Обеспечиваем доступ к пакету export_studio при любом способе вызова
project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if project_root not in sys.path:
    sys.path.insert(0, project_root)

from export_studio.gui.editor_window import open_export_studio

def main():
    debug = "--debug" in sys.argv or "-d" in sys.argv
    project_path = next(
        (arg for arg in sys.argv[1:] if not arg.startswith("-") and arg.lower().endswith(".esproj")),
        None,
    )
    open_export_studio(debug=debug, project_path=project_path)

if __name__ == "__main__":
    main()
