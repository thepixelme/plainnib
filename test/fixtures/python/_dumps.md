# How the files in api/ were made

They are griffe's JSON for the package in `pylib/src/geometry`, made with griffe 2.4.1 from a
copy of `pylib` on another computer, in the folder that holds `src`:

```sh
griffe dump geometry -s src --full --docstyle google -o geometry-google.json
griffe dump geometry -s src --full --docstyle numpy -o geometry-numpy.json
griffe dump geometry -s src --full -o geometry-plain.json
```

A dump names the folder it was made in, as an absolute path, so each was then changed to say
`/home/dev/pylib` there instead, and nothing else: `relative_package_filepath` and the line
numbers are as griffe wrote them. To make them again, run the same commands, then put
`/home/dev/pylib` in place of the folder's own path.

`shapes.py`, `io/svg.py` and `_units.py` are written in Google's style, and `measure.py` in
NumPy's, so each of the first two files has docstrings split into sections and docstrings that
don't follow its style.
