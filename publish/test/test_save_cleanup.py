import datetime
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parents[1]))
from save_cleanup import parse, superfluous

TODAY = datetime.date(2027, 1, 1)


class SaveCleanup(unittest.TestCase):
    def test_keeps_recent_copies_and_the_last_of_every_month(self):
        names = [f'karte_{t}_10-00-00.geojson' for t in
                 ('2026-10-05', '2026-10-26', '2026-11-02', '2026-11-30', '2026-12-04', '2026-12-28')]
        self.assertEqual(superfluous(names, TODAY), ['karte_2026-10-05_10-00-00.geojson', 'karte_2026-11-02_10-00-00.geojson'])

    def test_older_than_six_months_only_the_last_of_the_year_stays(self):
        names = [f'karte_{t}_10-00-00.geojson' for t in ('2025-11-30', '2025-12-29', '2026-05-31', '2026-06-30', '2026-07-27', '2026-12-28')]
        self.assertEqual(superfluous(names, TODAY), ['karte_2025-11-30_10-00-00.geojson', 'karte_2026-05-31_10-00-00.geojson', 'karte_2026-06-30_10-00-00.geojson'])

    def test_files_are_judged_separately_and_the_newest_copy_stays(self):
        names = ['a_2025-03-01_10-00-00.geojson', 'a_2025-03-02_10-00-00.geojson', 'a_RV_2025-03-01_10-00-00.geojson']
        self.assertEqual(superfluous(names, TODAY), ['a_2025-03-01_10-00-00.geojson'])

    def test_everything_without_a_date_stays(self):
        names = ['a.geojson', 'a_2025-03-01.geojson', 'a_2025-13-01_10-00-00.geojson', 'a_2025-03-01_10-00-00.zip', '../a_2025-03-01_10-00-00.geojson']
        self.assertEqual(superfluous(names, TODAY), [])

    def test_listing(self):
        self.assertEqual(parse('  12 a b.geojson\n0 c.json\n4096 ordner/\n\n'), {'a b.geojson': 12, 'c.json': 0})


if __name__ == '__main__':
    unittest.main()
