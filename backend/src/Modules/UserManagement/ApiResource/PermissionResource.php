<?php

declare(strict_types=1);

namespace App\Modules\UserManagement\ApiResource;

use App\Modules\UserManagement\Application\PermissionView;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * One permission — `{code, module, description, sod_rows, margin_side}`, §4.4.3's Permission row: the three columns the
 * `permission` table has, where the code sits in ADR-008 §2's SoD table, and its margin side.
 *
 * **No `id`: the table has none — its primary key is `code`.** Ruled by the owner 2026-09-23 (roles
 * slice 1, Q3+Q4): a synthetic `id` would be a second name for one value. It is the single pinned,
 * database-checked exception to API-23 step 2 (`ResponseShapeTest::NO_ID_RESOURCES`).
 * **`module` ships as stored** (`Modules\Purchasing`, PC-1a's vocabulary); a display label is a
 * client-side mapping.
 *
 * A plain DTO, **not** an ApiResource: it has no operation of its own. It must keep exactly this name,
 * beside its list envelope, because `ResponseShapeTest::dtoClassOf()` resolves a List-only resource by
 * the `<Resource>Resource` convention.
 *
 * **`sod_rows[]` — V2-C-5, added in roles slice 4 C0** (deferred to `CreateRole`/`UpdateRole` by owner ruling Q2 of
 * 2026-09-23, on `PermissionListTest::noRoleCompositionShipsWithoutSodRows`, and landed one commit ahead of them so that
 * tripwire is satisfied before either operation arrives). One `{id, half}` per SoD row naming the code, `half` being
 * `preparing` or `controlled`; `[]` for a code on no split. Derived from `SeparationOfDuty`, so the role-composition screen
 * (IA-O-9) refuses a split at selection time from the table the server refuses it from (PC-4 at composition).
 * `PermissionListTest::sodRowsAreTheSeparationOfDutyTableForEveryCode` holds it equal for every code.
 *
 * **`margin_side` — BK-7 (2026-12-03).** `cost` | `sale` | `none`: whether the code, on its own, is a cost or a sale source
 * under PC-12 clause 2, derived by `MarginSources::sideOf()`. A label for the role-composition screen, never the margin
 * warning (that is `margin_exposure`, whose every-`.view` exemption no label can express). Sound only while every source is
 * one code and no code is on both sides; withdrawn or replaced by a list (`margin_sides`) if either fails, with `SEC`.
 * `PermissionListTest::marginSideIsMarginSourcesForEveryCode` holds it equal to the source tables for every code.
 */
final class PermissionResource
{
    public function __construct(
        public string $code,
        public string $module,
        public string $description,
        /** @var list<array{id: string, half: 'preparing'|'controlled'}> */
        #[SerializedName('sod_rows')]
        public array $sodRows,
        /** @var 'cost'|'sale'|'none' */
        #[SerializedName('margin_side')]
        public string $marginSide,
    ) {
    }

    public static function fromView(PermissionView $view): self
    {
        return new self($view->code, $view->module, $view->description, $view->sodRows, $view->marginSide);
    }
}
