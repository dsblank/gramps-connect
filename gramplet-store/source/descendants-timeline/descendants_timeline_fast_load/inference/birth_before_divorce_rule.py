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

from descendants_timeline_fast_load.inference.rule import Rule
from descendants_timeline_fast_load.inference.rule_context import RuleContext

from descendants_timeline_fast_load.model.temporal_target import (
    TemporalOwnerType,
    TemporalTarget,
    TargetSemantic,
)

from descendants_timeline_fast_load.model.event import EventSemantic
from descendants_timeline_fast_load.model.family_event_ref import FamilyRoleSemantic
from descendants_timeline_fast_load.model.temporal_constraint import (
    ConstraintOperator,
    ConstraintStrength,
    TemporalConstraint,
)
from descendants_timeline_fast_load.model.temporal_evidence import (
    EvidenceOwnerType,
)


class BirthBeforeDivorceRule(Rule):
    rule_id = "BIRTH_BEFORE_DIVORCE"
    strength = ConstraintStrength.HARD

    def is_applicable(
        self,
        target: TemporalTarget,
        context: RuleContext,
    ) -> bool:
        return (
            target.owner_type is TemporalOwnerType.PERSON
            and target.semantic is TargetSemantic.BIRTH
        )

    def evaluate(
        self,
        target: TemporalTarget,
        context: RuleContext,
    ) -> tuple[TemporalConstraint, ...]:

        if not self.is_applicable(target, context):
            return ()

        divorce_evidences = context.divorce_evidences_for_parent(
            target.owner_id
        )

        constraints = []

        for divorce_evidence in divorce_evidences:
            family = context.data.families.get(
                divorce_evidence.owner_id
            )

            if family is None:
                continue

            if target.owner_id not in (
                family.parent1_id,
                family.parent2_id,
            ):
                continue

            if divorce_evidence.date.normalized_maximum is None:
                continue

            constraints.append(
                TemporalConstraint(
                    target=target,
                    operator=ConstraintOperator.BEFORE_OR_EQUAL,
                    bound=divorce_evidence.date.normalized_maximum,
                    rule_id=self.rule_id,
                    strength=self.strength,
                    evidences=(divorce_evidence,),
                )
            )

        return tuple(constraints)