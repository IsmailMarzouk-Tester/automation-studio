import json
import runpy
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path

from openpyxl import Workbook


module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "packages/runner/excel-data.py"))
load = module["load"]
InvalidWorkbook = module["InvalidWorkbook"]


class ExcelTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "test.xlsx"
        self.book = Workbook()
        self.addCleanup(self.book.close)
        self.sheet = self.book.active
        self.sheet.title = "بيانات"

    def read(self, sheet=""):
        self.book.save(self.path)
        return load(self.path, sheet)

    def test_scalar_types_dates_and_sparse_rows_round_trip(self):
        self.sheet.append([" ID ", "enabled", "count", "fraction", "day", "time", "optional"])
        self.sheet.append(["0001", False, 0, 1.25, date(2026, 11, 24), datetime(2026, 11, 24, 13, 45)])
        self.sheet.cell(5, 2, True)
        result = self.read()
        self.assertEqual(result["columns"][0], "ID")
        self.assertEqual(result["rows"], [[2, ["0001", False, 0, 1.25, "2026-11-24T00:00:00", "2026-11-24T13:45:00", ""]],
                                          [5, ["", True, "", "", "", "", ""]]])
        self.assertEqual(result["sheet"], "بيانات")
        self.assertEqual(json.loads(json.dumps(result)), result)

    def test_sheet_selection_and_workbook_immutability(self):
        self.sheet.append(["ID"])
        self.sheet.append([1])
        self.sheet.sheet_state = "hidden"
        visible = self.book.create_sheet("Visible")
        visible.append(["ID"])
        visible.append([2])
        self.book.save(self.path)
        before = self.path.read_bytes()
        self.assertEqual(load(self.path, "")["rows"], [[2, [2]]])
        self.assertEqual(load(self.path, "بيانات")["rows"], [[2, [1]]])
        with self.assertRaisesRegex(InvalidWorkbook, "not found"):
            load(self.path, "missing")
        self.assertEqual(self.path.read_bytes(), before)

    def test_invalid_headers_are_identified(self):
        for headers in [["A", " A "], ["A", None, "C"], [1]]:
            with self.subTest(headers=headers):
                self.sheet.delete_rows(1)
                self.sheet.append(headers)
                with self.assertRaisesRegex(InvalidWorkbook, "row 1"):
                    self.read()

    def test_error_formula_and_out_of_range_integer_have_coordinates(self):
        self.sheet.append(["key"])
        for value in ["=1+2", "#DIV/0!", 9007199254740992]:
            with self.subTest(value=value):
                self.sheet["A2"] = value
                with self.assertRaisesRegex(InvalidWorkbook, "A2"):
                    self.read()

    def test_values_outside_header_and_oversize_dimensions_fail(self):
        self.sheet.append(["A"])
        self.sheet.cell(3, 2, "orphan")
        with self.assertRaisesRegex(InvalidWorkbook, "row 3"):
            self.read()
        self.sheet.cell(2, 257, "too wide")
        with self.assertRaisesRegex(InvalidWorkbook, "256 columns"):
            self.read()


if __name__ == "__main__":
    unittest.main()
