"""Evaluate phone floors and a held-out low section. See phone-survey.mjs."""
import base64
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree
from survey_validation import pair_summary, validated_fit


def laser(path, room):
    digest, n = {
        'honka': ('87fb7ebf5df4216ec80357e17d4657cf5c763be1fef420f155565930cd9ea0da', 1507668),
        'koivu': ('739ccd5e99385cbd7b3cc97002e249d6757060cd8b40440f0b00b4e13d1b0e35', 5211135),
    }[room]
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'Expected the original {room} gt_pd.ply.')
    # Six doubles and three bytes per point in these specific PLYs.
    return np.ndarray((n, 3), dtype='<f8', buffer=data,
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


def upper_sample(obj, seed, count=24000, minimum=-.45):
    rng = np.random.default_rng(seed)
    upper = obj[obj[:, :, 2].min(axis=1) > minimum]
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


def phone_ends(lines, axis, station, segments):
    cross = 1 - axis
    hits = []
    for run, line in enumerate(lines):
        a, b = line[:-1], line[1:]
        mask = (a[:, cross] <= station) != (b[:, cross] <= station)
        p, q = a[mask], b[mask]
        t = (station - p[:, cross]) / (q[:, cross] - p[:, cross])
        positions = p[:, axis] + (q[:, axis] - p[:, axis])*t
        hits.extend((float(value), run, edge, fraction) for value, edge, fraction in zip(positions, np.flatnonzero(mask), t))
    if len(hits) < 2 or min(hits)[0] == max(hits)[0]:
        return None, None
    ends = [min(hits)[0], max(hits)[0]]
    # Same order as phoneM, low then high. At exactly coincident hits, count
    # any highlighted incident segment selected by the crossing rule.
    def marked(ranges, edge, fraction):
        if not ranges or isinstance(ranges[0], int):
            return edge in ranges
        return any(i == edge and start <= fraction <= stop for i, start, stop in ranges)

    flags = {
        name: [any(marked(runs[run], edge, fraction) for value, run, edge, fraction in hits if value == end)
               for end in ends]
        for name, runs in segments.items()
    }
    return ends, flags


def compare(lines, band, limit, segments):
    rows = []
    for axis in (0, 1):
        extent = np.quantile(band[:, axis], [.01, .99])
        # Fixed central grid in Honka's file coordinates. Keep every attempt.
        count = (12, 7)[axis]
        for index in range(-count, count + 1):
            station = index / 5
            survey = survey_ends(band, axis, station, extent)
            phone, flags = phone_ends(lines, axis, station, segments)
            row = dict(axis=('X', '-Z')[axis], stationM=station, surveyM=survey,
                       phoneM=phone, endpointFlags=flags)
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
    # A flag at either endpoint prompts inspection. Score only supported
    # spans, once each, and distinguish misses from in-tolerance spans.
    within = gap <= limit*1000
    sensitivity = {}
    for name in segments:
        flagged = np.array([any(row['endpointFlags'][name]) for row in valid])
        sensitivity[name] = dict(flaggedOutside=int((flagged & ~within).sum()),
                                 flaggedWithin=int((flagged & within).sum()))
    return dict(attempts=len(rows), scored=len(valid), within=int(within.sum()),
                outside=int((~within).sum()), sensitivity=sensitivity,
                medianMm=np.median(gap), p95Mm=np.quantile(gap, .95), maxMm=gap.max(),
                commonScalePossible=low <= high, rows=rows)


def middle_spread(values):
    return np.ptp(np.quantile(values, [.1, .9]))


def check_floor(job, tree, heights, yaw, offset):
    """Sample survey heights directly under the phone-selected centers."""
    grid = job['grid']
    if grid is None:
        return None
    inverse = np.linalg.inv(np.reshape(job['toKey'], (4, 4)))
    cells = []
    for square in grid['squares']:
        col, row = square['col'], square['row']
        x = grid['x'] + (col + .5)*grid['size']
        z = grid['z'] + (row + .5)*grid['size']
        raw = inverse @ [x, job['floor'] + square['height'], z, 1.]
        center = horizontal(raw) @ rotation(yaw) + offset
        local = heights[tree.query_ball_point(center[:2], .05)]
        spread = middle_spread(local) if len(local) else None
        supported = len(local) >= 10 and spread <= 2*job['limit']
        cells.append(dict(col=col, row=row, xM=x, zM=z, phoneMm=1000*square['height'],
                          samples=len(local), spreadMm=1000*spread if len(local) else None,
                          surveyMm=1000*np.median(local) if supported else None))

    # Each instrument has its own floor origin. Compare signed B minus A
    # to cancel both origins without aligning or fitting the two floors.
    i, j = grid['pair']
    a, b = cells[i], cells[j]
    phone = b['phoneMm'] - a['phoneMm']
    survey = None
    if a['surveyMm'] is not None and b['surveyMm'] is not None:
        survey = b['surveyMm'] - a['surveyMm']
    pair = dict(indices=[i, j], phoneRiseMm=phone, surveyRiseMm=survey,
                phoneMinusSurveyMm=phone - survey if survey is not None else None)
    valid = [cell for cell in cells if cell['surveyMm'] is not None]
    return dict(columns=grid['columns'], rows=grid['rows'], sizeM=grid['size'],
                selected=len(cells), comparable=len(valid), pair=pair, cells=cells,
                pairs=pair_summary(cells, grid['size'], job['limit']),
                phoneSpreadMm=middle_spread([v['phoneMm'] for v in valid]) if len(valid) >= 2 else None,
                surveySpreadMm=middle_spread([v['surveyMm'] for v in valid]) if len(valid) >= 2 else None)


def leveling_trial(job, primary):
    # Keep the original footprint frame, station grid and survey registration
    # fixed. Only the phone mesh used to generate the new section has changed.
    trial = job['leveled']
    lines = list(paths(dict(toKey=job['toKey'], contours=trial['contours'])))
    differences, changes = [], []
    for row in primary['rows']:
        if 'differenceMm' not in row:
            continue
        ends, _ = phone_ends(lines, 0 if row['axis'] == 'X' else 1, row['stationM'], {})
        if ends is None:
            continue
        miss = 1000 * abs(ends[1] - ends[0] - row['surveyLengthM'])
        differences.append(miss)
        changes.append(miss - abs(row['differenceMm']))
    return dict(faces=trial['faces'], tiltDeg=trial['tiltDeg'], runs=len(lines),
                scored=len(differences), lost=primary['scored'] - len(differences),
                worse=sum(change > .01 for change in changes),
                within=sum(miss <= job['limit']*1000 for miss in differences),
                medianMm=np.median(differences) if differences else None)


def survey_axis(upper):
    """Diagnostic only. Consensus among upper patches is not measured gravity."""
    # Ignore the PLY normals (zero on Koivu). A local fit on 40 neighbors
    # estimates slope without using any floor measurements or phone data.
    if len(upper) < 1000:
        raise ValueError('Insufficient upper survey samples')
    picks = np.random.default_rng(7279).choice(len(upper), min(len(upper), 80000), replace=False)
    points = upper[picks]
    neighbors = upper[cKDTree(upper).query(points, k=40)[1]]
    neighbors -= neighbors.mean(axis=1, keepdims=True)
    values, vectors = np.linalg.eigh(neighbors.transpose(0, 2, 1) @ neighbors)
    normals = vectors[:, :, 0]
    use = (abs(normals[:, 2]) > .98) & (values[:, 0] < .02*values[:, 1])
    directions = normals[use] / normals[use, 2, None]
    if len(directions) < 1000:
        raise ValueError('Insufficient horizontal upper surfaces for the sensitivity trial')
    normal = np.median(directions, axis=0)
    normal /= np.linalg.norm(normal)
    # Orthogonal axes with the new vertical expressed in survey coordinates.
    y = np.cross(normal, [1, 0, 0])
    y /= np.linalg.norm(y)
    basis = np.column_stack((np.cross(y, normal), y, normal))
    return basis, dict(up=normal.tolist(), patches=len(directions),
                       tiltDeg=float(np.degrees(np.arccos(normal[2]))))


def raw_floor_study(job, obj, survey):
    # Estimate a low, widely supported survey level independently of the
    # phone. The level is used for masks only, never as a registration target.
    z = survey[:, 2]
    low = np.quantile(z, .01)
    level, counts = np.unique(np.floor(z[(z >= low - .1) & (z < low + .45)]*100), return_counts=True)
    peak = (level[counts.argmax()] + .5)/100
    band = abs(z - peak) < .05
    if len(np.unique(np.floor(survey[band, :2]), axis=0)) < 4:
        raise ValueError('Insufficient laser floor support')
    floor = np.median(z[band])
    minimum = job['floor'] + .7
    upper = obj[obj[:, :, 2].min(axis=1) > minimum]
    # Reserve entire 0.5 m patches of triangle centroids before sampling.
    _, tile = np.unique(np.floor(upper.mean(axis=1)*2), axis=0, return_inverse=True)
    withheld = np.random.default_rng(7280).random(tile.max()+1)[tile] < .2
    holdout = upper_sample(upper[withheld], 7284, 6000, minimum)
    truth = survey[z > floor + .7]
    fits, positions = [], []
    grid = job['grid']
    centers = horizontal(np.array([[grid['x']+(sq['col']+.5)*grid['size'], job['floor'],
                                    grid['z']+(sq['row']+.5)*grid['size']] for sq in grid['squares']]))
    for seed in (7281, 7282, 7283):
        phone = upper_sample(upper[~withheld], seed, minimum=minimum)
        yaw, offset, diagnostics = validated_fit(phone, holdout, truth, rotation, center, tangent_planes)
        positions.append((centers @ rotation(yaw) + offset)[:, :2])
        fits.append(dict(seed=seed, yawRad=yaw, offsetM=offset.tolist(), **diagnostics))
    motion = max(np.linalg.norm(a-b, axis=1).max() for a in positions for b in positions)
    if motion >= .05:
        raise ValueError('Registration moves a grid center by at least one survey radius')
    near = abs(z-floor) <= .1
    tree = cKDTree(survey[near, :2])
    heights = z[near] - floor
    for fit in fits:
        fit['grid'] = check_floor(job, tree, heights, fit['yawRad'], fit['offsetM'])
    return dict(room=job['room'], scan=job['scan'], surveyFloorM=floor, limitM=job['limit'],
                cutM=job['cut'], maxCenterMovementMm=motion*1000, floorChecks=fits)


def main():
    job = json.load(sys.stdin)
    obj = horizontal(np.frombuffer(base64.b64decode(job['vertices']), dtype='f4').reshape(-1, 3, 3))
    survey = laser(sys.argv[1], job['room'])
    if job['room'] == 'koivu':
        report = raw_floor_study(job, obj, survey)
        # Post hoc sensitivity check. Preserve the raw comparison including
        # unsupported points. The OBJ, phone grid and A/B pair stay frozen.
        basis, axis = survey_axis(survey[survey[:, 2] > report['surveyFloorM'] + .7])
        trial = raw_floor_study(job, obj, survey @ basis)
        report['axisTrial'] = {**axis, **trial}
        print(json.dumps(report, allow_nan=False, indent=2))
        return
    lines = list(paths(job))
    z = survey[:, 2]
    floor = np.median(z[(z > -.05) & (z < .1)])
    near = abs(z - floor) <= .1
    floor_tree = cKDTree(survey[near, :2])
    heights = z[near] - floor
    results, floor_checks = [], []
    for seed in (7281, 7282, 7283):
        yaw, offset = fit(upper_sample(obj, seed), survey[z > .7])
        floor_checks.append(dict(seed=seed, grid=check_floor(job, floor_tree, heights, yaw, offset)))
        floor_gap = (job['scan']['floorM'] + offset[2] - floor)*1000
        for width in ((5, 3, 10) if seed == 7281 else (5,)):
            mask = abs(z - floor - job['cut']) <= width / 1000
            band = ((survey[mask] - offset) @ rotation(-yaw))[:, :2]
            results.append(dict(seed=seed, halfBandMm=width, points=len(band),
                                phoneFloorMinusSurveyMm=floor_gap, yawRad=yaw,
                                offsetM=offset.tolist(), **compare(lines, band, job['limit'], job['segments'])))
    print(json.dumps(dict(scan=job['scan'], surveyFloorM=floor, cutM=job['cut'],
                          limitM=job['limit'], results=results, floorChecks=floor_checks,
                          levelingTrial=leveling_trial(job, results[0])),
                     allow_nan=False, indent=2))


if __name__ == '__main__':
    main()
