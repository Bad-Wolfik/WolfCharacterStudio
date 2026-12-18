Wolf 2.0a.1 — Surface/Cage geodesic candidate selection
Requires 2.0a (included geodesic_zones.py for consistency).
Stop Wolf Warp; extract into project root with paths preserved; replace files.
Restart Wolf Warp, reload the browser and re-equip the garments to trigger a fresh fit.

The 2.0a fallback candidate was not reached when Surface+Cage passed first.
Now the accepted Surface+Cage mesh also gets an optional topology-aware
weight candidate. It must pass the existing independent Quality Gate, reduce
sampled penetration loss, and not increase exact body/self intersections or
area distortion counts in any of the same seven control poses compared with
that accepted Surface+Cage candidate BEFORE PSD. Otherwise retain its weights.
The existing PSD step runs afterwards. If selected, the method label includes
"+ Geodesic"; if not, the old label remains and diagnostics record the reason.
No Quality Gate thresholds changed. No body hiding or mesh deletion added.

Test: wolf-warp\.venv\Scripts\python.exe -m unittest discover -s wolf-warp/tests -p "test_*.py" -v
Sandbox: 15 passed, 2 skipped (libigl not installed). Three new selection tests.
Full live Pose Fit, exact libigl and visual verification not run in sandbox.
This patch is not XPBD and does not guarantee removal of remaining clipping.
