"""Read a project workbook into scalar test data. The CLI owns process lifetime."""

import json
from hashlib import sha256
from io import BytesIO
import math
import sys
from datetime import date, time
from zipfile import ZipFile


class InvalidWorkbook(ValueError):
    pass


def scalar(cell):
    if cell.data_type in ("e", "f"):
        raise InvalidWorkbook(f"Excel cell {cell.coordinate} contains an error or formula. Supply its literal value.")
    value = cell.value
    if value is None:
        return ""
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, int) and abs(value) > 2**53 - 1:
        raise InvalidWorkbook(f"Excel cell {cell.coordinate} exceeds the exact integer range. Store this identifier as text.")
    if isinstance(value, (bool, str, int)) or isinstance(value, float) and math.isfinite(value):
        return value
    raise InvalidWorkbook(f"Excel cell {cell.coordinate} requires text, a number, a boolean or a date.")


def read_sheet(sheet):
    # Some producers save an incorrect worksheet dimension. Read the actual rows.
    sheet.reset_dimensions()
    headers = None
    data = []
    output_size = 0
    for row_number, cells in enumerate(sheet.iter_rows(), 1):
        if row_number > 10001:
            raise InvalidWorkbook("An Excel sheet can contain up to 10000 data rows.")
        width = max((i for i, cell in enumerate(cells, 1) if cell.value is not None), default=0)
        if width > 256:
            raise InvalidWorkbook(f"Excel row {row_number} exceeds 256 columns.")
        if row_number == 1:
            headers = [scalar(cell) for cell in cells[:width]]
            if not headers or any(not isinstance(h, str) or not h.strip() for h in headers):
                raise InvalidWorkbook("Excel row 1 requires a nonempty text header for every column.")
            headers = [h.strip() for h in headers]
            if len(set(headers)) != len(headers):
                raise InvalidWorkbook("Excel row 1 contains duplicate column names.")
        elif width:
            if width > len(headers):
                raise InvalidWorkbook(f"Excel row {row_number} has a value outside the header columns.")
            values = [scalar(cell) for cell in cells[:width]] + [""] * (len(headers) - width)
            output_size += len(json.dumps(values, ensure_ascii=False).encode("utf-8"))
            if output_size > 6 * 1024 * 1024:
                raise InvalidWorkbook("The selected Excel sheet exceeds 6 MiB of test data.")
            data.append([row_number, values])
    if headers is None:
        raise InvalidWorkbook("The selected Excel sheet has no header row.")
    return {"sheet": sheet.title, "columns": headers, "rows": data}


def load(path, requested):
    from openpyxl import load_workbook

    with open(path, "rb") as source:
        content = source.read(16 * 1024 * 1024 + 1)
    if len(content) > 16 * 1024 * 1024:
        raise InvalidWorkbook("Excel input exceeds the 16 MiB workbook limit.")
    with ZipFile(BytesIO(content)) as archive:
        parts = archive.infolist()
        if len(parts) > 4096 or sum(part.file_size for part in parts) > 64 * 1024 * 1024:
            raise InvalidWorkbook("The expanded Excel workbook exceeds the reader limits.")
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=False, keep_links=False)
    try:
        candidates = workbook.worksheets
        if requested:
            sheet = next((ws for ws in candidates if ws.title == requested), None)
            if sheet is None:
                raise InvalidWorkbook("The named Excel worksheet was not found.")
        else:
            sheet = next((ws for ws in candidates if ws.sheet_state == "visible"), None)
            if sheet is None:
                raise InvalidWorkbook("The Excel workbook has no visible worksheet.")
        return {**read_sheet(sheet), "sha256": sha256(content).hexdigest()}
    finally:
        workbook.close()


if __name__ == "__main__":
    try:
        payload = load(sys.argv[1], sys.argv[2])
    except ImportError:
        payload = {"outcome": "blocked", "reason": "Install the Excel reader dependencies into the selected Python environment."}
    except InvalidWorkbook as error:
        payload = {"outcome": "invalid", "reason": str(error)}
    except Exception:
        payload = {"outcome": "invalid", "reason": "Could not read this XLSX workbook. Check its format and contents."}
    print(json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
