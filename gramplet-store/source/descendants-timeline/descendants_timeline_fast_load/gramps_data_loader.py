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
#
# Copyright (C) 2026      Claude AI (wish coding by Brian McCullough)
# build 20261210.1947

"""Collecte FIFO des références accessibles depuis une racine Gramps."""

from collections import deque
from contextlib import nullcontext
from dataclasses import replace
from functools import partial

from descendants_timeline_fast_load.cooperative_steps import complete
from descendants_timeline_fast_load.gramps_data_adapter import GrampsDataAdapter
from descendants_timeline_fast_load.gramps_data_converter import convert_date_is_empty, convert_event, convert_event_date_object, convert_family, convert_person
from descendants_timeline_fast_load.gramps_date_normalization import (
    DateNormalizationRejected,
    normalize_gramps_date,
)
from descendants_timeline_fast_load.model.event import EventSemantic
from descendants_timeline_fast_load.model.family_event_ref import FamilyRoleSemantic
from descendants_timeline_fast_load.model.genealogy import RawGenealogyData
from descendants_timeline_fast_load.model.person_event_ref import EventRoleSemantic
from descendants_timeline_fast_load.model.temporal import TemporalValue


_UNIQUE_PERSON_SEMANTICS = (EventSemantic.BIRTH, EventSemantic.DEATH)
_UNIQUE_FAMILY_SEMANTICS = (EventSemantic.MARRIAGE, EventSemantic.DIVORCE)


def _collapse_identical_event_refs(refs, events, role, semantics):
    """Retire les références d'événements strictement identiques.

    Deux événements principaux de même sémantique et de même date
    (document Gramps et valeur normalisée identiques) sont considérés
    comme un doublon de saisie : seul le premier est conservé. Les
    événements dont les dates diffèrent restent tous présents et
    continuent d'être signalés comme anomalie.
    """

    seen = set()
    kept = []

    for ref in refs:
        event = events.get(ref.event_id)

        if (
            event is None
            or ref.semantic_role is not role
            or event.semantic not in semantics
        ):
            kept.append(ref)
            continue

        key = (event.semantic, event.date_document, event.date)

        if key in seen:
            continue

        seen.add(key)
        kept.append(ref)

    return tuple(kept)


def _collapse_identical_events(persons, families, events):
    """Applique le dédoublonnage aux personnes et aux familles collectées."""

    for person_id, person in list(persons.items()):
        refs = _collapse_identical_event_refs(
            person.event_refs, events,
            EventRoleSemantic.PRINCIPAL, _UNIQUE_PERSON_SEMANTICS,
        )
        if len(refs) != len(person.event_refs):
            persons[person_id] = replace(person, event_refs=refs)

    for family_id, family in list(families.items()):
        refs = _collapse_identical_event_refs(
            family.event_refs, events,
            FamilyRoleSemantic.FAMILY, _UNIQUE_FAMILY_SEMANTICS,
        )
        if len(refs) != len(family.event_refs):
            families[family_id] = replace(family, event_refs=refs)


class GrampsDataLoader:
    def __init__(self, adapter, name_formatter, *, diagnostics=None):
        self._adapter = adapter
        self._name_formatter = name_formatter
        self._diagnostics = diagnostics

    def __call__(self, root_handle, *, diagnostics=None) -> RawGenealogyData:
        return complete(self._iter_load(root_handle, diagnostics=diagnostics))

    def _iter_load(self, root_handle, *, diagnostics=None):
        diagnostics = self._diagnostics if diagnostics is None else diagnostics
        with (
            diagnostics.phase("collection")
            if diagnostics is not None
            else nullcontext()
        ):
            persons = {}
            families = {}
            events = {}
            date_normalization_diagnostics = []
            pending = deque()
            scheduled = set()

            def schedule(object_type, handle):
                task = (object_type, handle)
                if task not in scheduled:
                    scheduled.add(task)
                    pending.append(task)

            readers = {
                "person": self._adapter.get_person,
                "family": self._adapter.get_family,
                "event": self._adapter.get_event,
            }
            if diagnostics is not None and isinstance(self._adapter, GrampsDataAdapter):
                readers = {
                    kind: partial(reader, diagnostics=diagnostics)
                    for kind, reader in readers.items()
                }
            # Load only what the view needs: the root, its descendants,
            # their spouses, the families where a descendant is a parent,
            # and the events of all of them. An "expand" task follows a
            # descendant into its own families. A "spouse" task loads one
            # step further, the spouse's other families ("edge" families)
            # with their partners and children, so a spouse's dates can
            # still be estimated from those marriages and births. Nothing
            # past that edge is loaded. Following every link loaded most
            # of a large tree (55,368 people for a root with 336
            # descendants).
            schedule("person", root_handle)
            schedule("expand", root_handle)
            yield None
            while pending:
                object_type, handle = pending.popleft()
                if object_type == "expand":
                    for family_id in persons[handle].family_ids:
                        schedule("family", family_id)
                    continue
                if object_type == "spouse":
                    for family_id in persons[handle].family_ids:
                        if ("family", family_id) not in scheduled:
                            schedule("edge", family_id)
                    continue
                edge = object_type == "edge"
                if edge:
                    object_type = "family"
                source = readers[object_type](handle)
                label = (
                    "Root person"
                    if object_type == "person" and handle == root_handle
                    else object_type.capitalize()
                )
                if source is None:
                    raise LookupError(f"{label} not found: {handle}")
                returned_handle = source.get_handle()
                if returned_handle != handle:
                    raise ValueError(
                        f"{label} handle mismatch: requested {handle}, returned {returned_handle}"
                    )

                if object_type == "person":
                    person = convert_person(source, self._name_formatter)
                    persons[person.person_id] = person
                    for ref in person.event_refs:
                        schedule("event", ref.event_id)
                elif object_type == "family":
                    family = convert_family(source)
                    families[family.family_id] = family
                    for parent_id in (family.parent1_id, family.parent2_id):
                        if parent_id is not None:
                            schedule("person", parent_id)
                            if not edge:
                                schedule("spouse", parent_id)
                    for ref in family.child_refs:
                        schedule("person", ref.person_id)
                        if not edge:
                            schedule("expand", ref.person_id)
                    for ref in family.event_refs:
                        schedule("event", ref.event_id)
                else:
                    date_object = convert_event_date_object(source)
                    temporal_value = TemporalValue.unknown()
                    if date_object is not None and not convert_date_is_empty(date_object):
                        try:
                            result = normalize_gramps_date(
                                date_object, event_id=handle,
                            )
                        except DateNormalizationRejected as rejection:
                            # A date form the addon cannot interpret yet:
                            # keep the event without a date rather than
                            # failing the whole view.
                            date_normalization_diagnostics.append(rejection.diagnostic)
                        else:
                            temporal_value = result.temporal_value
                            if result.diagnostic is not None:
                                date_normalization_diagnostics.append(result.diagnostic)
                    event = convert_event(source, temporal_value)
                    events[event.event_id] = event
                yield None

            # Drop links to families outside the loaded set: a spouse's
            # parents and other marriages, a descendant's second parent
            # family. RawGenealogyData requires every link to be loaded.
            for person_id, person in list(persons.items()):
                parent_family_ids = tuple(
                    f for f in person.parent_family_ids if f in families
                )
                family_ids = tuple(f for f in person.family_ids if f in families)
                if (parent_family_ids != person.parent_family_ids
                        or family_ids != person.family_ids):
                    persons[person_id] = replace(
                        person,
                        parent_family_ids=parent_family_ids,
                        family_ids=family_ids,
                    )

            _collapse_identical_events(persons, families, events)

            data = RawGenealogyData(
                persons=persons,
                families=families,
                events=events,
                root_person_id=root_handle,
                date_normalization_diagnostics=tuple(date_normalization_diagnostics),
            )
            if diagnostics is not None:
                diagnostics.increment("persons_collected", len(data.persons))
                diagnostics.increment("families_collected", len(data.families))
                diagnostics.increment("events_collected", len(data.events))
            return data
