"""Living Planet – shared library of the hero data pipeline (see tools/earth-pipeline/README.md)."""
import os

os.environ.setdefault('GDAL_CACHEMAX', '256')  # MB; the default is 5 % of the memory for every process
