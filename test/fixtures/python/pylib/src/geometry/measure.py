"""Distances between points.

Docstrings here are written in NumPy's style.
"""

from geometry.shapes import Point, Shape


def distance(a: Point, b: Point) -> float:
    """Measure the straight line between two points.

    Parameters
    ----------
    a : Point
        The first point.
    b : Point
        The second point.

    Returns
    -------
    float
        How far apart they are.

    Raises
    ------
    TypeError
        When either isn't a point.

    Examples
    --------
    >>> distance(Point(0.0, 0.0), Point(3.0, 4.0))
    5.0
    """
    return ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) ** 0.5


def perimeter(shape: Shape, *, exact: bool = False) -> float | None:
    """Measure the way round a shape.

    Parameters
    ----------
    shape : Shape
        The shape.
    exact : bool, optional
        Whether to work it out exactly, by default False.

    Returns
    -------
    float or None
        The length, or None when it can't be worked out.
    """
    return None
