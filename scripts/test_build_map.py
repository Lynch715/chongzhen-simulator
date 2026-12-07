import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import fiona
import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_origin
from shapely.geometry import Point, box, mapping


class MapPipelineTest(unittest.TestCase):
    def test_local_grid_generation_and_admin_filter(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            extent = box(107, 33, 128, 45)
            gulf = box(118.2, 38.2, 119.4, 39.3)
            def vector(name, rows):
                path = root / (name + ".geojson")
                path.write_text(json.dumps({"type":"FeatureCollection","features":[
                    {"type":"Feature","geometry":mapping(geometry),"properties":attributes}
                    for geometry,attributes in rows
                ]}), encoding="utf-8")
                return path
            shapefile = root / "ne_10m_land.shp"
            with fiona.open(shapefile, "w", driver="ESRI Shapefile", crs="EPSG:4326",
                            schema={"geometry":"Polygon", "properties":{"name":"str"}}) as layer:
                layer.write({"geometry":mapping(extent.difference(gulf)), "properties":{"name":"land"}})
            land = root / "ne_10m_land.zip"
            with ZipFile(land, "w") as archive:
                for file in root.glob("ne_10m_land.*"):
                    if file != land:
                        archive.write(file, arcname=file.name)
            prefectures = vector("prefectures", [(extent,{"name":"府","beg_yr":1620,"end_yr":1644})])
            provinces = vector("provinces", [
                (extent,{"name":"有效省","beg_yr":1620,"end_yr":1644}),
                (box(115,38,117,41),{"name":"未来省","beg_yr":1720,"end_yr":1800}),
            ])
            dem = root / "elevation.tif"
            with rasterio.open(dem, "w", driver="GTiff", width=1050, height=600, count=1, dtype="float32",
                               transform=from_origin(107,45,.02,.02), crs="EPSG:4326", nodata=-9999) as dataset:
                dataset.write(np.full((600,1050),120,dtype="float32"),1)
            output, preview, report = root/"hexes.json", root/"preview.png", root/"cities.csv"
            args = [sys.executable,str(Path(__file__).with_name("build_map.py")),
                    "--dem",str(dem),"--land",str(land),"--prefectures",str(prefectures),"--provinces",str(provinces),
                    "--output",str(output),"--preview",str(preview),"--city-report",str(report),"--strict-cities"]
            preflight = subprocess.run([*args,"--check-inputs"],check=True,capture_output=True,text=True)
            self.assertIn("输入预检通过：2430 格",preflight.stdout)
            self.assertIn("1620 年有效面：府级 1 个，省级 1 个",preflight.stdout)
            self.assertFalse(any(path.exists() for path in (output,preview,report)))
            empty_year = subprocess.run([*args,"--check-inputs","--admin-year","1650"],capture_output=True,text=True)
            self.assertNotEqual(empty_year.returncode,0)
            self.assertIn("1650 年与指定范围内没有有效面",empty_year.stderr)
            points = vector("province-points",[(Point(116.4,39.9),{"name":"省治"})])
            wrong_geometry = subprocess.run([*args,"--check-inputs","--provinces",str(points)],capture_output=True,text=True)
            self.assertNotEqual(wrong_geometry.returncode,0)
            self.assertIn("需要时间序列面图层，读取到 Point",wrong_geometry.stderr)

            result = subprocess.run(args,check=True,capture_output=True,text=True)
            self.assertIn("2430 格",result.stdout)
            data = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual((data["source"],data["cols"],data["rows"]),("gis",54,45))
            self.assertEqual(data["cityProvinces"]["jingshi"],"有效省")
            cells = data["hexes"]
            self.assertEqual(len(cells),2430)
            self.assertTrue(any(h["terrain"]=="sea" and h["elevMean"] is None for h in cells))
            self.assertTrue(any(h["terrain"]=="plain" and h["prefecture"]=="府" and h["elevMean"]==120 and h["elevStd"]==0 for h in cells))
            self.assertTrue(all(h["province"]!="未来省" for h in cells))
            self.assertTrue(any(h["pass"]=="喜峰口" and h["wall"] for h in cells))
            self.assertTrue(any(h["river"] for h in cells))
            self.assertEqual({h["owner1627"] for h in cells},{"sea","ming","jin","mongol","korea"})
            with report.open(encoding="utf-8-sig", newline="") as handle:
                audit = list(csv.DictReader(handle))
            self.assertEqual(len({row["cellId"] for row in audit}),len(audit))
            self.assertTrue(all(row["status"]=="通过" and row["terrain"]!="sea" for row in audit))
            capital = next(row for row in audit if row["cityId"]=="jingshi")
            self.assertEqual(capital["sourceProvince"],"有效省")
            self.assertEqual(capital["cellProvince"],"有效省")
            self.assertEqual(cells[int(capital["cellId"])]["owner1627"],"ming")
            with Image.open(preview) as image:
                self.assertEqual(image.format,"PNG")
            original=output.read_bytes()
            rejected = subprocess.run([*args,"--bounds","115","37","118","41"],capture_output=True,text=True)
            self.assertNotEqual(rejected.returncode,0)
            self.assertIn("座城池检查未通过",rejected.stderr)
            self.assertEqual(output.read_bytes(),original)
            self.assertIn("不在范围内",report.read_text(encoding="utf-8-sig"))
            dem.unlink()
            failure=subprocess.run(args,capture_output=True,text=True)
            self.assertNotEqual(failure.returncode,0)
            self.assertIn("找不到本地文件",failure.stderr)
            self.assertEqual(output.read_bytes(),original)


if __name__ == "__main__":
    unittest.main()
