Wolf Character Studio 2.0a — experimental topology-aware weights
===============================================================

Install: extract this ZIP into the existing Wolf Character Studio root,
keeping the wolf-warp/ directory structure. Replace the two existing .py
files if prompted. Stop Wolf Warp first. Keep a backup of pose_fit.py
and dt_core/geodesic_zones.py if you have edited them after WolfReviewSmall.zip.

Changed:
- dt_core/geodesic_zones.py: exact libigl geodesics on connected welded
  garment meshes; SciPy weighted-edge graph approximation if libigl
  is unavailable or edge topology is non-manifold. Anatomical local-axis
  seeds + geodesic competition; conservative distal weight restriction.
  No original mesh vertices, UV, bind matrices, or body visibility changed.
  Unsupported rigs, ambiguous anchors and disconnected meshes are skipped.
- pose_fit.py: add new experimental option after the existing surface/cage
  phase, compare alongside WeightXfer, original and anatomical options.
  The original independent geometry and seven-pose checks still apply.
  If a surface/cage option passes earlier, the new option is not needed
  by this stage and may not be evaluated.
- tests/test_geodesic_zones.py: regression checks for actual male/female
  garment assets, synthetic leakage, rotation invariance, unsupported rig,
  and exact libigl when installed.

Run from the root (Windows CMD):
wolf-warp\.venv\Scripts\python.exe -m unittest discover -s wolf-warp/tests -p "test_*.py" -v

Full numeric Pose Fit regression, may be slow:
wolf-warp\.venv\Scripts\python.exe wolf-warp\tests\test_real_vrm.py --sex female --item knit_mh --pose --out WOLF_TEST_20a_knit.json
wolf-warp\.venv\Scripts\python.exe wolf-warp\tests\test_real_vrm.py --sex female --item denim --pose --out WOLF_TEST_20a_denim.json

Results in Linux sandbox with NumPy/SciPy:
- Existing geometry gate: 9 passed.
- New tests: 3 passed, 2 skipped because libigl not installed here.
  Four real assets were exercised in the graph test.
- Original weights: meaningful change on female/male knit (56/60 vertices);
  no meaningful changes for original denim weights. These are candidate
  statistics, not evidence that intersections improved.
- Full real multi-pose regression and visual editor tests not completed.
- The robust-laplacian backend, bind-space transformations, arbitrary rig
  mapping, XPBD, morph sync and Unity export are NOT implemented in this patch.
- This is not a finished 2.0a release; do not lower Quality Gate thresholds
  or treat a rejected result as an accepted garment.

No third-party source files or assets copied into this patch.
libigl is optional, already installed on the user's PC as 2.6.3.
