"""Units of length, kept in a private module and exported by the package."""


class Unit:
    """A unit of length.

    Args:
        name: What the unit is called.
        metres: How many metres one unit is.
    """

    def __init__(self, name: str, metres: float = 1.0) -> None:
        self.name = name
        self.metres = metres

    def to_metres(self, length: float) -> float:
        """Turn a length in this unit into metres.

        Args:
            length: The length, in this unit.

        Returns:
            The length, in metres.
        """
        return length * self.metres


def _scale(factor: float) -> float:
    """A private helper."""
    return factor
