"""Points and shapes on a flat plane, and the distances between them.

Import what you need from the package itself:

```python
from geometry import Point, distance
```
"""

from geometry._units import Unit
from geometry.measure import distance
from geometry.shapes import Circle, Point

__all__ = ["Point", "Circle", "Unit", "distance", "ORIGIN", "make_unit"]

ORIGIN: Point = Point(0.0, 0.0)
"""The point where both axes cross."""

_registry: dict[str, Point] = {}


def make_unit(unit: Unit | None = None) -> Point:
    """Make the point one step right and one step up.

    Args:
        unit: What one step is. Without it, a step is 1.

    Returns:
        The point at (1, 1), in the unit given.
    """
    return Point(1.0, 1.0)


def not_listed() -> None:
    """A public function that `__all__` leaves out."""
