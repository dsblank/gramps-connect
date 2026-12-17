# Copyright (C) 2026 philippe Pouliquen <ph.plqn@proton.me>
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program; if not, see <https://www.gnu.org/licenses/>.

"""Index des cibles temporelles reconnues dans la généalogie."""

from __future__ import annotations

from dataclasses import dataclass
from types import MappingProxyType
from typing import Mapping

from descendants_timeline_fast_load.model.temporal_target import TemporalTarget
from descendants_timeline_fast_load.model.temporal_target_entry import TemporalTargetEntry


@dataclass(frozen=True, slots=True)
class TemporalTargetIndex:
    """Index immuable des états initiaux des cibles temporelles.

    Chaque TemporalTarget est associé à son TemporalTargetEntry.

    L'index ne construit pas les cibles, ne détecte pas les anomalies
    et n'effectue aucune inférence. Il garantit uniquement la cohérence
    et l'immutabilité de l'association target -> entry.
    """

    entries: Mapping[TemporalTarget, TemporalTargetEntry]

    def __post_init__(self) -> None:
        if not isinstance(self.entries, Mapping):
            raise TypeError("entries must be a Mapping.")

        copied_entries = dict(self.entries)

        for target, entry in copied_entries.items():
            if not isinstance(target, TemporalTarget):
                raise TypeError(
                    "Each key of entries must be a TemporalTarget."
                )

            if not isinstance(entry, TemporalTargetEntry):
                raise TypeError(
                    "Each value of entries must be a TemporalTargetEntry."
                )

            if target != entry.target:
                raise ValueError(
                    "Each key of entries must match entry.target."
                )

        object.__setattr__(
            self,
            "entries",
            MappingProxyType(copied_entries),
        )

    def get(
        self,
        target: TemporalTarget,
    ) -> TemporalTargetEntry | None:
        """Retourne l'entrée associée à target, ou None si la cible n'existe pas."""

        if not isinstance(target, TemporalTarget):
            raise TypeError("target must be a TemporalTarget.")

        return self.entries.get(target)