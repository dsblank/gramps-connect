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

"""Anomalies structurelles associées aux cibles temporelles."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum


class TemporalTargetAnomalyType(str, Enum):
    """Type d'anomalie structurelle affectant une cible temporelle."""

    MULTIPLE_PRINCIPAL_EVENTS = "MULTIPLE_PRINCIPAL_EVENTS"
    FUTURE_EVENT = "FUTURE_EVENT"


@dataclass(frozen=True, slots=True)
class TemporalTargetAnomaly:
    """Anomalie structurelle affectant une cible temporelle.

    L'objet décrit uniquement l'anomalie et les événements Gramps
    qui en sont à l'origine. Il ne vérifie pas leur existence dans
    RawGenealogyData et ne produit aucun diagnostic destiné à l'interface.
    """

    anomaly_type: TemporalTargetAnomalyType
    event_ids: tuple[str, ...]

    def __post_init__(self) -> None:
        if not isinstance(self.anomaly_type, TemporalTargetAnomalyType):
            raise TypeError(
                "anomaly_type must be a TemporalTargetAnomalyType."
            )

        if not isinstance(self.event_ids, tuple):
            raise TypeError("event_ids must be a tuple.")

        if not self.event_ids:
            raise ValueError("An anomaly must reference at least one event.")

        if any(
            not isinstance(event_id, str) or not event_id.strip()
            for event_id in self.event_ids
        ):
            raise ValueError(
                "Each event_id must be a non-empty string."
            )

        if len(set(self.event_ids)) != len(self.event_ids):
            raise ValueError(
                "event_ids must not contain duplicates."
            )

        if (
            self.anomaly_type
            is TemporalTargetAnomalyType.MULTIPLE_PRINCIPAL_EVENTS
            and len(self.event_ids) < 2
        ):
            raise ValueError(
                "MULTIPLE_PRINCIPAL_EVENTS requires at least two events."
            )
