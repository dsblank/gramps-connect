"""Stand-in for Gramps' gramps.gen.plug in Gramps Connect's browser build
of Gramps (see scripts/build-gramps-wheel.py): only the Gramplet base
class, for running desktop text Gramplets. Gramps' plugin registry,
reports, menus and options aren't here."""

from ._gramplet import Gramplet

__all__ = ["Gramplet"]
