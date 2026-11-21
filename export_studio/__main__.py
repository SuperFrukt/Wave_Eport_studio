"""
Точка входа для автономного запуска Export Studio:
python -m export_studio
"""

from export_studio.gui.editor_window import ExportStudioWindow

def main():
    studio = ExportStudioWindow()
    studio.run()

if __name__ == "__main__":
    main()
