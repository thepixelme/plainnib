"""Points, and the shapes made from them.

Docstrings here are written in Google's style.
"""

from __future__ import annotations

import math
from typing import ClassVar

type Pair = tuple[float, float]
"""Two coordinates: how far right, then how far up."""

DEFAULT_NAME = "shape"
"""What a shape is called when nothing else names it."""


class Shape:
    """A shape on the plane.

    Attributes:
        name: What the shape is called.
    """

    name: str = DEFAULT_NAME
    sides: ClassVar[int] = 0
    """How many straight sides the shape has."""

    def area(self) -> float:
        """Work out the shape's area.

        Returns:
            The area, in square units.

        Raises:
            NotImplementedError: Always, since a plain shape has no area.
        """
        raise NotImplementedError


class Point:
    """A point on the plane.

    Examples:
        Points are made from two coordinates:

        >>> Point(3.0, 4.0).norm
        5.0
    """

    x: float
    """How far right the point is."""
    y: float
    """How far up the point is."""

    def __init__(self, x: float = 0.0, y: float = 0.0) -> None:
        """Make a point.

        Args:
            x: How far right.
            y: How far up.
        """
        self.x = x
        self.y = y

    def __repr__(self) -> str:
        return f"Point({self.x}, {self.y})"

    @property
    def norm(self) -> float:
        """How far the point is from the origin."""
        return math.hypot(self.x, self.y)

    @classmethod
    def from_pair(cls, pair: Pair) -> Point:
        """Make a point from a pair of coordinates.

        Args:
            pair: The coordinates.

        Returns:
            The point.
        """
        return cls(*pair)

    def moved(
        self,
        dx: float,
        /,
        dy: float = 0.0,
        *steps: float,
        scale: float = 1.0,
        **labels: str,
    ) -> Point:
        """Move the point.

        Args:
            dx: How far to move right.
            dy: How far to move up.
            *steps: More moves right, one after another.
            scale: What to multiply each move by.
            **labels: Names for the new point.

        Returns:
            A new point; this one stays where it is.

        Raises:
            ValueError: When `scale` is zero.

        Examples:
            >>> Point(1.0, 2.0).moved(1.0)
            Point(2.0, 2.0)
        """
        if scale == 0:
            raise ValueError("scale is zero")
        return Point(self.x + (dx + sum(steps)) * scale, self.y + dy * scale)

    def _check(self) -> bool:
        """Check the point, privately."""
        return math.isfinite(self.x) and math.isfinite(self.y)


class Circle(Shape):
    """A circle, from its centre and radius.

    See [the measures](https://example.com/measures) for more.
    """

    class Style:
        """How a circle is drawn."""

        stroke: str = "black"
        """The colour of its edge."""

    sides: ClassVar[int] = 0

    def __init__(self, centre: Point, radius: float) -> None:
        """Make a circle.

        Args:
            centre: Where its middle is.
            radius: How far its edge is from its middle.
        """
        self.centre = centre
        self.radius = radius

    def area(self) -> float:
        """Work out the circle's area.

        Returns:
            Pi times the square of the radius.
        """
        return math.pi * self.radius**2


def _helper() -> None:
    """A private function."""
