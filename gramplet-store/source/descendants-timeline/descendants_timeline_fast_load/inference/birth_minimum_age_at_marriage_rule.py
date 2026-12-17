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

from descendants_timeline_fast_load.model.temporal_constraint import (
    ConstraintOperator,
    ConstraintStrength,
    TemporalConstraint,
)

from .date_arithmetic import try_add_years
from .inference_parameters import get_min_marriage_age_years


class BirthMinimumAgeAtMarriageRule(Rule):
    rule_id = "BIRTH_MINIMUM_AGE_AT_MARRIAGE"
    strength = ConstraintStrength.SOFT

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

        marriage_evidences = context.marriage_evidences_for_parent(target.owner_id)

        constraints = []

        min_marriage_age_years = get_min_marriage_age_years()

        for marriage_evidence in marriage_evidences:
            marriage_maximum = (
                marriage_evidence.date.normalized_maximum
            )

            if marriage_maximum is None:
                continue

            bound = try_add_years(
                marriage_maximum,
                -min_marriage_age_years,
            )

            if bound is None:
                continue

            constraints.append(
                TemporalConstraint(
                    target=target,
                    operator=ConstraintOperator.BEFORE_OR_EQUAL,
                    bound=bound,
                    rule_id=self.rule_id,
                    strength=self.strength,
                    evidences=(marriage_evidence,),
                )
            )

        return tuple(constraints)
