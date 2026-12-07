#!/usr/bin/env python3
"""Build the 1627 game map from local GIS files. Compatible with Python 3.11."""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

import fiona
import numpy as np
import rasterio
from PIL import Image, ImageDraw
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds, transform_geom
from shapely import STRtree, make_valid
from shapely.geometry import LineString, Point, box, shape
from shapely.ops import unary_union
from shapely.prepared import prep

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
RAW = HERE / "raw"
GEO = HERE / "geo"
SQRT3 = math.sqrt(3)
COS_39 = 0.777  # The prototype rounded cos(39°) to three decimals.
PROTOTYPE = (107.8, 33.8, 126.4, 44.2)
FULL_MING = (97.0, 18.0, 126.0, 44.0)
PALETTE = {
    "sea": "#6d8f9a", "plain": "#d8cc9c", "hill": "#c6ae78", "mount": "#a48c62",
    "plateau": "#b29b74", "steppe": "#bcc08a", "desert": "#e3cf96",
}


@dataclass(frozen=True)
class Grid:
    west: float
    south: float
    east: float
    north: float
    edge: float

    @property
    def cols(self):
        return math.ceil((self.east - self.west) * COS_39 / (SQRT3 * self.edge)) + 1

    @property
    def rows(self):
        return math.ceil((self.north - self.south) / (1.5 * self.edge)) + 1

    def center(self, c, r):
        return self.edge * SQRT3 * (c + .5 * (r & 1)) + self.edge * SQRT3 / 2, self.edge * 1.5 * r + self.edge

    def lonlat(self, x, y):
        return self.west + x / COS_39, self.north - y

    def project(self, lon, lat):
        return (lon - self.west) * COS_39, self.north - lat

    @property
    def dem_bounds(self):
        x, y = self.center(self.cols - 1, self.rows - 1)
        east, south = self.lonlat(x + self.edge * SQRT3, y + self.edge)
        return self.west, south, east, self.north


@dataclass(frozen=True)
class AdminLayer:
    names: list[str]
    polygons: list
    index: STRtree

    def at(self, point):
        hits = self.index.query(point, predicate="covered_by")
        if not len(hits):
            return None
        # Prefer the most specific polygon when time-series records overlap.
        best = min(hits, key=lambda i: (self.polygons[i].area, self.names[i], int(i)))
        return self.names[best]


def vector_features(path, extent, layer=None):
    location = f"/vsizip/{path.resolve()}" if path.suffix.lower() == ".zip" else path
    with fiona.open(location, layer=layer) as source:
        if not source.crs:
            raise ValueError(f"矢量图层缺少 CRS：{path}")
        bounds = transform_bounds("EPSG:4326", source.crs, *extent)
        for feature in source.filter(bbox=bounds):
            if feature.geometry:
                geometry = make_valid(shape(transform_geom(source.crs, "EPSG:4326", feature.geometry)))
                yield geometry, dict(feature.properties)


def named_field(properties, field, aliases):
    names = {key.casefold(): key for key in properties}
    for candidate in ([field] if field else aliases):
        if candidate.casefold() in names:
            return properties[names[candidate.casefold()]]
    return None


def read_admin(path, extent, layer, name_field, year, start_field, end_field):
    names, polygons = [], []
    geometry_types = set()
    for geometry, properties in vector_features(path, extent, layer):
        geometry_types.add(geometry.geom_type)
        if geometry.geom_type not in {"Polygon", "MultiPolygon"}:
            continue
        begin = named_field(properties, start_field, ["beg_yr", "begin_yr", "start_year", "begyear", "beg"])
        end = named_field(properties, end_field, ["end_yr", "end_year", "endyear", "end"])
        if (start_field and begin is None) or (end_field and end is None):
            raise ValueError(f"找不到显式指定的起讫年份字段：{path}")
        if (begin not in (None, "") and year < int(begin)) or (end not in (None, "") and year > int(end)):
            continue
        name = named_field(properties, name_field, ["name_ch", "name_chn", "chinese", "name_zh", "name", "name_py"])
        if not name:
            raise ValueError(f"政区图层缺少地名。请为 {path} 指定 --prefecture-field 或 --province-field")
        names.append(str(name))
        polygons.append(geometry)
    if not polygons:
        if geometry_types and not geometry_types.intersection({"Polygon", "MultiPolygon"}):
            actual = "、".join(sorted(geometry_types))
            raise ValueError(f"政区输入需要时间序列面图层，读取到 {actual}：{path}")
        raise ValueError(f"政区图层在 {year} 年与指定范围内没有有效面：{path}")
    return AdminLayer(names, polygons, STRtree(polygons))


def read_dem(paths, bounds, step):
    west, south, east, north = bounds
    width, height = math.ceil((east - west) / step), math.ceil((north - south) / step)
    if width * height > 120_000_000:
        raise ValueError("高程工作栅格过大，请增加 --dem-step")
    heights = np.full((height, width), np.nan, dtype=np.float32)
    transform = from_origin(west, north, step, step)
    for path in paths:
        with rasterio.open(path) as source:
            if not source.crs:
                raise ValueError(f"高程文件缺少 CRS：{path}")
            w, s, e, n = transform_bounds(source.crs, "EPSG:4326", *source.bounds)
            left = max(0, math.floor((w - west) / step))
            right = min(width, math.ceil((e - west) / step))
            top = max(0, math.floor((north - n) / step))
            bottom = min(height, math.ceil((north - s) / step))
            if left >= right or top >= bottom:
                continue
            local = np.full((bottom - top, right - left), np.nan, dtype=np.float32)
            reproject(rasterio.band(source, 1), local, dst_transform=from_origin(west + left * step, north - top * step, step, step),
                      dst_crs="EPSG:4326", dst_nodata=np.nan, resampling=Resampling.nearest)
            view = heights[top:bottom, left:right]
            np.copyto(view, local, where=np.isfinite(local))
    return heights, transform


def cell_elevation(dem, land_pixels, grid, x, y, step):
    # Clip to the hex bounding box, then use pixel centers in its six straight edges.
    left = max(0, int((x - grid.edge * SQRT3 / 2) / (step * COS_39)))
    right = min(dem.shape[1], 1 + math.ceil((x + grid.edge * SQRT3 / 2) / (step * COS_39)))
    top = max(0, int((y - grid.edge) / step))
    bottom = min(dem.shape[0], 1 + math.ceil((y + grid.edge) / step))
    dx = np.abs((np.arange(left, right) + .5) * step * COS_39 - x)
    dy = np.abs((np.arange(top, bottom) + .5) * step - y)
    inside = (dx <= grid.edge * SQRT3 / 2) & (dy[:, None] + dx / SQRT3 <= grid.edge)
    values = dem[top:bottom, left:right][inside & land_pixels[top:bottom, left:right]]
    values = values[np.isfinite(values)]
    return (float(values.mean(dtype=np.float64)), float(values.std(dtype=np.float64))) if values.size else (None, None)


def load_geo(filename):
    return json.loads((GEO / filename).read_text(encoding="utf-8"))["features"]


def wall_lat(lon, wall):
    if lon <= wall[0][0]:
        return wall[0][1]
    for (a, b), (c, d) in zip(wall, wall[1:]):
        if a <= lon <= c:
            return b + (d - b) * (lon - a) / (c - a)
    return 42.2


def owner(lon, lat, wall):
    # Preserve the prototype's Liao/Guangning and Yalu boundary approximations.
    if lon > 124.3 and 33.1 <= lat < 40.15 + (lon - 124.3) * .6:
        return "korea"
    if (lat > 38.7 and lon > 122.05 + (lat - 40.7) * .35) or (lon > 121.45 and lat > 41.4):
        return "jin"
    return "mongol" if lat > wall_lat(lon, wall) + .05 else "ming"


def classify(mean, std, desert, north_of_wall, args):
    if std >= args.mountain_std or (mean >= args.mountain_min and std >= args.upland_std):
        return "mount"
    if desert:
        return "desert"
    if north_of_wall and std < args.plain_std:
        return "steppe"
    if mean >= args.plateau_min:
        return "plateau"
    if mean < args.plain_max and std < args.plain_std:
        return "plain"
    return "hill"


def preview(grid, cells, path, size):
    radius = size
    width = math.ceil((grid.cols + 1) * SQRT3 * radius)
    height = math.ceil((grid.rows * 1.5 + 1) * radius)
    image = Image.new("RGB", (width, height), PALETTE["sea"])
    draw = ImageDraw.Draw(image)
    offsets = [(math.cos(math.radians(60*k-90))*radius, math.sin(math.radians(60*k-90))*radius) for k in range(6)]
    for cell in cells:
        x, y = grid.center(cell["c"], cell["r"])
        x, y = x * radius / grid.edge, y * radius / grid.edge
        draw.polygon([(x + dx, y + dy) for dx, dy in offsets], fill=PALETTE[cell["terrain"]])
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)


def align_cities(grid, cells, provinces):
    cities = json.loads((ROOT / "src/data/cities.json").read_text(encoding="utf-8"))
    placed, hints, audit = set(), {}, []
    land = [h for h in cells if h["terrain"] != "sea"]
    for city in cities:
        lon, lat = city["lo"], city["la"]
        if city.get("southern") and not (grid.west <= lon <= grid.east and grid.south <= lat <= grid.north):
            continue
        notes = []
        row = dict(cityId=city["id"], city=city["n"], sourceLon=lon, sourceLat=lat, cellId=None,
                   cellLon=None, cellLat=None, terrain=None, sourceProvince=None, cellProvince=None,
                   prefecture=None, owner1627=city["own"], snapKm=None, status=notes)
        audit.append(row)
        if not (grid.west <= lon <= grid.east and grid.south <= lat <= grid.north):
            notes.append("不在范围内")
            continue
        expected = provinces.at(Point(lon, lat))
        row["sourceProvince"] = expected
        x, y = grid.project(lon, lat)

        def distance(h):
            cx, cy = grid.center(h["c"], h["r"])
            return (cx - x) ** 2 + (cy - y) ** 2

        matches = [h for h in land if h["i"] not in placed]
        if not matches:
            notes.append("没有可用陆地格")
            continue
        best = min(matches, key=distance)
        province_matches = [h for h in matches if expected and h["province"] == expected]
        if province_matches:
            same = min(province_matches, key=distance)
            if distance(same) <= (grid.edge * 3) ** 2:
                best = same
                hints[city["id"]] = expected
        placed.add(best["i"])
        best["owner1627"] = city["own"]
        # Use the same projection as the game. Kilometers are an approximation at 39°N.
        row.update(cellId=best["i"], cellLon=best["lon"], cellLat=best["lat"], terrain=best["terrain"],
                   cellProvince=best["province"], prefecture=best["prefecture"],
                   snapKm=round(math.sqrt(distance(best)) * 111.195, 2))
        if expected and best["province"] != expected:
            notes.append("吸附跨省")
        if not expected and city["own"] == "ming":
            notes.append("原坐标缺少省级覆盖")
        if distance(best) > (grid.edge * 3) ** 2:
            notes.append("吸附超过三倍格长")
    return hints, audit


def write_city_report(path, audit):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(audit[0]))
        writer.writeheader()
        for row in audit:
            writer.writerow({**row, "status": "、".join(row["status"]) or "通过"})


def check_dem_inputs(paths, extent):
    region = box(*extent)
    count = 0
    for path in paths:
        with rasterio.open(path) as source:
            if not source.crs:
                raise ValueError(f"高程文件缺少 CRS：{path}")
            bounds = box(*transform_bounds(source.crs, "EPSG:4326", *source.bounds))
            count += int(bounds.intersection(region).area > 0)
    if not count:
        raise ValueError("DEM 的地理范围与目标舆图无交集")
    return count


def build(args):
    bounds = args.bounds or (FULL_MING if args.full else PROTOTYPE)
    grid = Grid(*bounds, args.edge or (.11 if args.full else .16))
    extent = grid.dem_bounds
    clipping = box(*extent)
    parts = [g.intersection(clipping) for g, _ in vector_features(args.land, extent)
             if g.geom_type in {"Polygon", "MultiPolygon"}]
    land = unary_union(parts)
    if land.is_empty or not land.area:
        raise ValueError("海岸线输入应使用 Natural Earth 10m Land 面数据")
    land_test = prep(land)
    provinces = read_admin(args.provinces, extent, args.province_layer, args.province_field,
                           args.admin_year, args.start_field, args.end_field)
    prefectures = read_admin(args.prefectures, extent, args.prefecture_layer, args.prefecture_field,
                             args.admin_year, args.start_field, args.end_field)
    if args.check_inputs:
        tiles = check_dem_inputs(args.dem, extent)
        print(f"输入预检通过：{grid.cols * grid.rows} 格，{tiles}/{len(args.dem)} 份 DEM 与目标范围有交集。")
        print(f"{args.admin_year} 年有效面：府级 {len(prefectures.names)} 个，省级 {len(provinces.names)} 个。")
        print(f"含外沿的 WGS84 范围：{', '.join(f'{v:.5f}' for v in extent)}。")
        print("完整构图时逐格验收有效高程并核对城市落点。")
        return
    heights, transform = read_dem(args.dem, extent, args.dem_step)
    land_pixels = rasterize([(land, 1)], out_shape=heights.shape, transform=transform, dtype="uint8").astype(bool)
    rivers = unary_union([LineString([grid.project(*p) for p in f["geometry"]["coordinates"]])
                         for f in load_geo("ming_rivers.geojson")])
    wall = load_geo("ming_wall.geojson")[0]["geometry"]["coordinates"]
    wall_projected = LineString([grid.project(*p) for p in wall])
    desert = prep(unary_union([shape(f["geometry"]) for f in load_geo("deserts.geojson")]))
    missing = []
    cells = []
    for r in range(grid.rows):
        for c in range(grid.cols):
            x, y = grid.center(c, r)
            lon, lat = grid.lonlat(x, y)
            location, projected = Point(lon, lat), Point(x, y)
            on_land = land_test.covers(location)
            mean, std = cell_elevation(heights, land_pixels, grid, x, y, args.dem_step) if on_land else (None, None)
            terrain, side, prefecture, province = "sea", "sea", None, None
            if on_land:
                if mean is None or std is None:
                    missing.append((round(lon, 4), round(lat, 4)))
                terrain = classify(mean or 0, std or 0, desert.covers(location), lat > wall_lat(lon, wall) + .25, args)
                side = owner(lon, lat, wall)
                prefecture, province = prefectures.at(location), provinces.at(location)
                if not province:
                    province = {"korea":"朝鲜","mongol":"漠南蒙古","jin":"辽东"}.get(side)
            cells.append(dict(i=len(cells), c=c, r=r, lon=lon, lat=lat, terrain=terrain,
                              elevMean=None if mean is None else round(mean, 2), elevStd=None if std is None else round(std, 2),
                              river=on_land and projected.distance(rivers) < grid.edge * args.river_buffer,
                              wall=on_land and projected.distance(wall_projected) < grid.edge * args.wall_buffer,
                              pass_=None, prefecture=prefecture, province=province, owner1627=side))
    if missing:
        raise ValueError(f"{len(missing)} 个陆地格缺少高程，示例 {missing[:5]}。请补齐 DEM，留意外沿填充行列。")
    land_cells = [h for h in cells if h["terrain"] != "sea"]
    if not land_cells:
        raise ValueError("范围内没有陆地格")
    unmarked = {h["i"]:h for h in land_cells}
    for f in load_geo("ming_passes.geojson"):
        lon, lat = f["geometry"]["coordinates"]
        if not (grid.west <= lon <= grid.east and grid.south <= lat <= grid.north):
            continue
        if not unmarked:
            raise ValueError("关隘多于可用陆地格")
        nearest = min(unmarked.values(), key=lambda h: ((h["lon"]-lon)*COS_39)**2 + (h["lat"]-lat)**2)
        del unmarked[nearest["i"]]
        nearest["pass_"] = f["properties"]["name"]
        nearest["wall"] = True
    for cell in cells:
        cell["pass"] = cell.pop("pass_")
    hints, audit = align_cities(grid, cells, provinces)
    if args.city_report:
        write_city_report(args.city_report, audit)
        print(f"城池核对：{args.city_report}")
    issues = [f'{row["city"]}：{"、".join(row["status"])}' for row in audit if row["status"]]
    for issue in issues:
        print("城池检查：" + issue)
    if issues and args.strict_cities:
        raise ValueError(f"{len(issues)} 座城池检查未通过")
    payload = dict(source="gis", west=grid.west, east=grid.east, south=grid.south, north=grid.north,
                   edge=grid.edge, cos=COS_39, cols=grid.cols, rows=grid.rows, adminYear=args.admin_year,
                   cityProvinces=hints, hexes=cells)
    preview(grid, cells, args.preview, args.preview_radius)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(args.output.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        handle.write("\n")
    temporary.replace(args.output)
    print(f"生成 {len(cells)} 格（{grid.cols}列 × {grid.rows}行），陆地 {len(land_cells)} 格")
    print(f"舆图：{args.output}\n预览：{args.preview}")


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dem", type=Path, nargs="+", default=sorted(p for p in RAW.glob("*")
                        if p.suffix.lower() in {".tif", ".tiff", ".hgt"}), help="一个或多个本地 DEM GeoTIFF / SRTM HGT")
    land_shp, land_zip = RAW / "ne_10m_land.shp", RAW / "ne_10m_land.zip"
    default_land = land_zip if land_zip.is_file() and not land_shp.is_file() else land_shp
    parser.add_argument("--land", type=Path, default=default_land, help="Natural Earth 10m 陆地面或原始 ZIP")
    parser.add_argument("--prefectures", type=Path, default=RAW / "ming_prefectures.gpkg")
    parser.add_argument("--provinces", type=Path, default=RAW / "ming_provinces.gpkg")
    for flag in ("prefecture-layer", "province-layer", "prefecture-field", "province-field", "start-field", "end-field"):
        parser.add_argument("--" + flag)
    parser.add_argument("--admin-year", type=int, default=1620)
    parser.add_argument("--full", action="store_true", help="全明范围 97–126°E、18–44°N，默认格长 0.11°")
    parser.add_argument("--bounds", nargs=4, type=float, metavar=("WEST", "SOUTH", "EAST", "NORTH"))
    parser.add_argument("--edge", type=float, help="六边形边长（投影角度），原型范围默认 0.16°")
    for flag, default in {"dem-step": .008333333333333333, "plain-max": 250, "plain-std": 50, "mountain-std": 145,
                          "mountain-min": 1000, "upland-std": 95, "plateau-min": 1400,
                          "river-buffer": .75, "wall-buffer": .8}.items():
        parser.add_argument("--" + flag, type=float, default=default)
    parser.add_argument("--strict-cities", action="store_true")
    parser.add_argument("--check-inputs", action="store_true", help="检查本地输入、坐标系、图层年份和 DEM 范围")
    parser.add_argument("--city-report", type=Path, help="输出逐城落点和省份核对 CSV")
    parser.add_argument("--preview-radius", type=int, default=6)
    parser.add_argument("--output", type=Path, default=ROOT / "src/data/hexes.json")
    parser.add_argument("--preview", type=Path, default=HERE / "preview.png")
    args = parser.parse_args()
    w, s, e, n = args.bounds or (FULL_MING if args.full else PROTOTYPE)
    if not (-180 <= w < e <= 180 and -90 <= s < n <= 90):
        parser.error("经纬度范围无效")
    if args.edge is not None and not (math.isfinite(args.edge) and args.edge > 0):
        parser.error("--edge 必须为正数")
    if not (math.isfinite(args.dem_step) and args.dem_step > 0 and 1 <= args.preview_radius <= 40):
        parser.error("--dem-step 必须为有限正数，--preview-radius 须在 1 到 40 之间")
    if args.dem_step >= (args.edge or (.11 if args.full else .16)) / 2:
        parser.error("--dem-step 必须小于半个格长")
    missing = [] if args.dem else ["高程 DEM：将 GeoTIFF/HGT 放入 scripts/raw/，或使用 --dem"]
    for label, path in [("Natural Earth 陆地面", args.land), ("府级政区面", args.prefectures),
                        ("省级政区面", args.provinces), *(("高程 DEM", path) for path in args.dem)]:
        if not path.is_file():
            missing.append(f"{label}：找不到本地文件 {path}")
    if missing:
        parser.error("缺少本地地图输入\n  " + "\n  ".join(missing))
    if any(p.suffix.lower() not in {".tif", ".tiff", ".hgt"} for p in args.dem):
        parser.error("DEM 须为本地 GeoTIFF 或 HGT 文件")
    if not args.check_inputs and args.city_report:
        used = [args.output, args.preview, args.land, args.prefectures, args.provinces, *args.dem]
        if args.city_report.resolve() in {path.resolve() for path in used}:
            parser.error("--city-report 须是独立的 CSV 路径")
    return args


if __name__ == "__main__":
    try:
        args = arguments()
        os.environ["PROJ_NETWORK"] = "OFF"
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="FALSE"):
            build(args)
    except (ValueError, OSError, rasterio.errors.RasterioError, fiona.errors.FionaError) as error:
        raise SystemExit(f"构图失败：{error}") from error
