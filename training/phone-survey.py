"""Evaluate a held-out low section of one Honka survey. See phone-survey.mjs."""
import base64
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree


def laser(path):
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != '87fb7ebf5df4216ec80357e17d4657cf5c763be1fef420f155565930cd9ea0da':
        raise ValueError('Expected the original Honka gt_pd.ply.')
    # Six doubles and three bytes per point in this specific PLY.
    return np.ndarray((1507668, 3), dtype='<f8', buffer=data,
                      offset=data.index(b'end_header\n') + 11, strides=(51, 8)).copy()


def horizontal(xyz):
    # OBJ is Y-up. Use a right-handed Z-up frame for both captures.
    return xyz[..., [0, 2, 1]] * [1., -1., 1.]


def paths(job):
    inverse = np.linalg.inv(np.reshape(job['toKey'], (4, 4)))
    for line in job['contours']:
        raw = np.column_stack((line, np.ones(len(line)))) @ inverse.T
        yield horizontal(raw)[:, :2]


def rotation(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])


def center(points):
    return np.quantile(points, [.01, .99], axis=0).mean(axis=0)


def upper_sample(obj, seed, count=24000):
    rng = np.random.default_rng(seed)
    upper = obj[obj[:, :, 2].min(axis=1) > -.45]
    cross = np.cross(upper[:, 1] - upper[:, 0], upper[:, 2] - upper[:, 0])
    weights = np.linalg.norm(cross, axis=1)
    tri = upper[rng.choice(len(upper), count, p=weights / weights.sum())]
    bary = rng.exponential(size=(count, 3))
    return ((bary / bary.sum(axis=1)[:, None])[:, :, None] * tri).sum(axis=1)


def tangent_planes(points, tree):
    # Fit local normals from the survey coordinates alone.
    normals = np.zeros_like(points)
    for begin in range(0, len(points), 30000):
        chunk = points[begin:begin + 30000]
        neighbors = points[tree.query(chunk, k=16)[1]]
        centered = neighbors - neighbors.mean(axis=1)[:, None, :]
        covariance = centered.transpose(0, 2, 1) @ centered
        normals[begin:begin + len(chunk)] = np.linalg.eigh(covariance)[1][:, :, 0]
    return normals


def fit(phone, truth):
    # Upper surfaces only. Rigid translation and yaw, no fitted scale or tilt.
    coarse = truth[::9]
    tree = cKDTree(coarse)
    normals = tangent_planes(coarse, tree)

    def refine(a, d, pts, iterations, radius):
        for _ in range(iterations):
            rotated = pts @ rotation(a)
            placed = rotated + d
            dist, idx = tree.query(placed, distance_upper_bound=radius)
            keep = dist < radius
            n = normals[idx[keep]]
            if len(n) < len(pts) * .2:
                break
            xy = rotated[keep]
            jacobian = np.column_stack((n, xy[:, 0]*n[:, 1] - xy[:, 1]*n[:, 0]))
            residual = np.sum((coarse[idx[keep]] - placed[keep])*n, axis=1)
            weight = 1 / np.sqrt(1 + (residual / (radius*.2))**2)
            step = np.linalg.lstsq(jacobian*weight[:, None], residual*weight, rcond=None)[0]
            d = d + step[:3]
            a += step[3]
            if np.linalg.norm(step) < 1e-6:
                break
        return a, d

    trials = []
    pts = phone[:3200]
    target = center(truth)
    for a in np.deg2rad(np.arange(0, 360, 10)):
        d = target - center(phone @ rotation(a))
        a, d = refine(a, d, pts, 10, .55)
        distances = tree.query(pts @ rotation(a) + d, distance_upper_bound=.25)[0]
        trials.append((np.minimum(distances, .25).mean(), a, d))
    _, a, d = min(trials, key=lambda row: row[0])
    return refine(a, d, phone, 20, .13)


def survey_ends(band, axis, station, extent):
    # Do not use the phone endpoints to select a matching wall. Require the
    # survey to bracket the station on both faces near its own outer bounds.
    cross = 1 - axis
    local = band[abs(band[:, cross] - station) < .1]
    if len(local) < 10:
        return
    ends = []
    for extreme, bound in zip((np.min, np.max), extent):
        outer = extreme(local[:, axis])
        cluster = local[abs(local[:, axis] - outer) <= .025]
        if abs(bound - outer) > .15 or len(cluster) < 5:
            return
        if not np.min(cluster[:, cross]) < station < np.max(cluster[:, cross]):
            return
        ends.append(float(np.median(cluster[:, axis])))
    return ends


def phone_ends(lines, axis, station):
    cross = 1 - axis
    hits = []
    for line in lines:
        a, b = line[:-1], line[1:]
        mask = (a[:, cross] <= station) != (b[:, cross] <= station)
        p, q = a[mask], b[mask]
        t = (station - p[:, cross]) / (q[:, cross] - p[:, cross])
        hits.extend(p[:, axis] + (q[:, axis] - p[:, axis])*t)
    if len(hits) >= 2 and max(hits) > min(hits):
        return [float(min(hits)), float(max(hits))]


def compare(lines, band, limit):
    rows = []
    for axis in (0, 1):
        extent = np.quantile(band[:, axis], [.01, .99])
        # Fixed central grid in Honka's file coordinates. Keep every attempt.
        count = (12, 7)[axis]
        for index in range(-count, count + 1):
            station = index / 5
            survey = survey_ends(band, axis, station, extent)
            phone = phone_ends(lines, axis, station)
            row = dict(axis=('X', '-Z')[axis], stationM=station, surveyM=survey, phoneM=phone)
            rows.append(row)
            if survey and phone:
                row['surveyLengthM'] = survey[1] - survey[0]
                row['phoneLengthM'] = phone[1] - phone[0]
                row['differenceMm'] = 1000*(row['phoneLengthM'] - row['surveyLengthM'])
    valid = [row for row in rows if 'differenceMm' in row]
    if not valid:
        raise ValueError('No measurable spans')
    gap = np.abs([row['differenceMm'] for row in valid])
    low = max((row['surveyLengthM'] - limit)/row['phoneLengthM'] for row in valid)
    high = min((row['surveyLengthM'] + limit)/row['phoneLengthM'] for row in valid)
    return dict(attempts=len(rows), scored=len(valid), within=int((gap <= limit*1000).sum()),
                medianMm=np.median(gap), p95Mm=np.quantile(gap, .95), maxMm=gap.max(),
                commonScalePossible=low <= high, rows=rows)


def main():
    job = json.load(sys.stdin)
    obj = horizontal(np.frombuffer(base64.b64decode(job['vertices']), dtype='f4').reshape(-1, 3, 3))
    lines = list(paths(job))
    survey = laser(sys.argv[1])
    z = survey[:, 2]
    floor = np.median(z[(z > -.05) & (z < .1)])
    results = []
    for seed in (7281, 7282, 7283):
        yaw, offset = fit(upper_sample(obj, seed), survey[z > .7])
        floor_gap = (job['scan']['floorM'] + offset[2] - floor)*1000
        for width in ((5, 3, 10) if seed == 7281 else (5,)):
            mask = abs(z - floor - job['cut']) <= width / 1000
            band = ((survey[mask] - offset) @ rotation(-yaw))[:, :2]
            results.append(dict(seed=seed, halfBandMm=width, points=len(band),
                                phoneFloorMinusSurveyMm=floor_gap, yawRad=yaw,
                                offsetM=offset.tolist(), **compare(lines, band, job['limit'])))
    print(json.dumps(dict(scan=job['scan'], surveyFloorM=floor, cutM=job['cut'],
                          limitM=job['limit'], results=results), allow_nan=False, indent=2))


if __name__ == '__main__':
    main()
