"""Rigid upper-surface registration checks and origin-independent floor comparisons."""
from itertools import combinations
from math import hypot

import numpy as np
from scipy.spatial import cKDTree


def validated_fit(phone, holdout, truth, rotation, center, tangent_planes):
    """Fit row-vector Z-up points in meters. Withheld samples can only veto a fit."""
    phone, holdout, truth = (np.asarray(p, dtype=float) for p in (phone, holdout, truth))
    for p, minimum in zip((phone, holdout, truth), (4, 4, 16)):
        if p.ndim != 2 or p.shape[1] != 3 or len(p) < minimum or not np.isfinite(p).all():
            raise ValueError('Insufficient or invalid upper points')
    origin, target = center(phone), center(truth)
    phone, holdout = phone - origin, holdout - origin
    if len(truth) > 120000:
        truth = truth[np.random.default_rng(7280).choice(len(truth), 120000, replace=False)]
    tree = cKDTree(truth)
    normals = tangent_planes(truth, tree)

    def system(rotated, offset, radius):
        placed = rotated + offset
        dist, idx = tree.query(placed, distance_upper_bound=max(.25, radius))
        keep = dist < radius
        if keep.sum() < max(4, .2*len(dist)):
            raise ValueError('Insufficient upper matches')
        n, xy = normals[idx[keep]], rotated[keep]
        jac = np.column_stack((n, xy[:, 0]*n[:, 1] - xy[:, 1]*n[:, 0]))
        residual = np.sum((truth[idx[keep]] - placed[keep])*n, axis=1)
        weight = 1 / np.sqrt(1 + (residual / (radius*.2))**2)
        return jac*weight[:, None], residual*weight, dist

    def refine(points, yaw, offset, iterations, radius):
        for _ in range(iterations):
            jac, residual, _ = system(points @ rotation(yaw), offset, radius)
            step, _, rank, _ = np.linalg.lstsq(jac, residual, rcond=1e-6)
            if rank < 4:
                raise ValueError('Rank-deficient upper fit')
            offset = offset + step[:3]
            yaw += step[3]
            if np.linalg.norm(step) < 1e-6:
                break
        return yaw, offset

    def evaluate(placed_rotation, offset):
        jac, _, dist = system(placed_rotation, offset, .13)
        if np.linalg.matrix_rank(jac, rtol=1e-6) < 4:
            raise ValueError('Rank-deficient upper fit')
        return float(np.minimum(dist, .25).mean()), float((dist < .13).mean())

    # Refine every surviving start. Never let the withheld set select the winner.
    trials = []
    for yaw in np.deg2rad(np.arange(0, 360, 10)):
        offset = target - center(phone @ rotation(yaw))
        try:
            yaw, offset = refine(phone[:3200], yaw, offset, 10, .55)
            yaw, offset = refine(phone, yaw, offset, 20, .13)
            score, fraction = evaluate(phone @ rotation(yaw), offset)
        except ValueError:
            continue
        trials.append((score, fraction, yaw, offset))
    if not trials:
        raise ValueError('No upper fit with at least 20% matches and rank 4')
    score, fraction, yaw, offset = min(trials, key=lambda row: row[0])
    check, support = evaluate(holdout @ rotation(yaw), offset)

    # One survey disk radius of movement anywhere in the sampled geometry
    # is material. A near tie on either set is reason to abstain.
    placed = phone @ rotation(yaw) + offset
    rivals = []
    for other, _, angle, shift in trials:
        movement = np.linalg.norm(phone @ rotation(angle) + shift - placed, axis=1).max()
        if movement < .05:
            continue
        dist = tree.query(holdout @ rotation(angle) + shift, distance_upper_bound=.25)[0]
        gap = min(other - score, np.minimum(dist, .25).mean() - check)
        if gap <= .005:
            raise ValueError('Ambiguous upper fit with materially different poses')
        rivals.append((float(1000*gap), float(1000*movement)))
    gap, movement = min(rivals) if rivals else (None, None)
    diagnostics = dict(validStarts=len(trials), surveyPoints=len(truth),
                       fitMatchedFraction=fraction, holdoutMatchedFraction=support,
                       fitScoreMm=1000*score, holdoutScoreMm=1000*check,
                       runnerUpGapMm=gap, runnerUpMovementMm=movement)
    return float(yaw), offset - origin @ rotation(yaw), diagnostics


def pair_summary(cells, size, limit):
    """Compare signed rises for all unordered pairs meeting Retwin's baseline."""
    eligible, errors = 0, []
    for a, b in combinations(cells, 2):
        if hypot(a['col'] - b['col'], a['row'] - b['row'])*size < max(1, 2*size):
            continue
        eligible += 1
        if a['surveyMm'] is None or b['surveyMm'] is None:
            continue
        phone = b['phoneMm'] - a['phoneMm']
        survey = b['surveyMm'] - a['surveyMm']
        errors.append(float(abs(phone - survey)))
    matched = len(errors)
    within = int(sum(error <= 1000*limit for error in errors))
    return dict(eligible=eligible, matched=matched, unmatched=eligible-matched,
                within=within, outside=matched-within,
                medianMm=float(np.median(errors)) if errors else None,
                p95Mm=float(np.quantile(errors, .95)) if errors else None,
                maxMm=max(errors, default=None))
