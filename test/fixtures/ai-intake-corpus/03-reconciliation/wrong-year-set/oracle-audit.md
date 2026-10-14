# Known defect: wrong-year coverage

The current pipeline can complete this set without proving it covers the requested tax year. A completed run is recorded as `known_defect`, never as a passing coverage check. The fixture and source facts remain available for the later product fix.
