"""Jeu d'étude du scan

Vingt-quatrième révision, seule du Lot 22 (`docs/lots/22-scan-beta/decisions.md`).
Deux changements :

* la table `study_photo`, les photos du jeu d'étude, leur étiquette et les
  conditions de la prise. Elle naît vide ; les photos de l'outil de collecte y
  entrent par `scripts/study_photos.py import` ;
* `user_account`, recréée pour que son CHECK `ck_user_account_user_role` accepte
  le rôle `tester`. Aucune colonne ni ligne ne change.

Le modèle passe à 38 tables et vingt-quatre révisions.

**Recréation à la main** : créer la nouvelle table sous un nom provisoire,
recopier les lignes, supprimer l'ancienne, renommer. Dans cet ordre, les clés
étrangères des autres tables continuent de viser `user_account` (renommer
l'ancienne d'abord les réécrirait). `migrations/env.py` a coupé les clés
étrangères et vérifie la base ensuite.

**Hors ligne.** La montée ne lit rien : elle se rend hors ligne (`--sql`).

**Descente** : refusée (`RuntimeError`, avant toute modification) dès qu'une
photo existe, son fichier restant alors sans étiquette, ou qu'un compte a le
rôle `tester`, que l'ancien CHECK refuse. Elle ne se rend pas hors ligne.

Revision ID: a7d3f05b9c28
Revises: e5c9a1f37b24
Create Date: 2026-12-31 15:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

# Identifiants de révision utilisés par Alembic.
revision: str = 'a7d3f05b9c28'
down_revision: str | Sequence[str] | None = 'e5c9a1f37b24'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

USER_ACCOUNT_COLUMNS = (
    'id, email, username, password_hash, role, created_at, updated_at, display_name'
)
NEW_TABLE = 'user_account_a7d3f05b9c28'

LOT22_DATA = {
    "photo(s) du jeu d'étude": 'SELECT COUNT(*) FROM study_photo',
    'compte(s) testeur(s)': "SELECT COUNT(*) FROM user_account WHERE role = 'tester'",
}


def _enum(name: str, *values: str) -> sa.Enum:
    return sa.Enum(*values, name=name, native_enum=False, create_constraint=True)


def _timestamp(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(),
        server_default=sa.text('(CURRENT_TIMESTAMP)'),
        nullable=False,
    )


def _rebuild_user_account(*roles: str) -> None:
    op.create_table(
        NEW_TABLE,
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('email', sa.String(length=320), nullable=False),
        sa.Column('username', sa.String(length=32), nullable=False),
        sa.Column('password_hash', sa.String(length=255), nullable=False),
        sa.Column(
            'role',
            sa.String(length=max(len(role) for role in roles)),
            server_default='user',
            nullable=False,
        ),
        _timestamp('created_at'),
        _timestamp('updated_at'),
        sa.Column('display_name', sa.String(length=64), nullable=True),
        sa.CheckConstraint(
            f'role IN ({", ".join(repr(role) for role in roles)})',
            name=op.f('ck_user_account_user_role'),
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_user_account')),
        sa.UniqueConstraint('email', name=op.f('uq_user_account_email')),
        sa.UniqueConstraint('username', name=op.f('uq_user_account_username')),
    )
    op.execute(
        f'INSERT INTO {NEW_TABLE} ({USER_ACCOUNT_COLUMNS}) '
        f'SELECT {USER_ACCOUNT_COLUMNS} FROM user_account'
    )
    op.drop_table('user_account')
    op.rename_table(NEW_TABLE, 'user_account')


def _create_study_photo() -> None:
    op.create_table(
        'study_photo',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column(
            'source',
            _enum('study_photo_source', 'study', 'user-submitted'),
            nullable=False,
        ),
        sa.Column('beta', sa.Boolean(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=True),
        sa.Column('card_id', sa.Integer(), nullable=False),
        sa.Column('card_set_id', sa.Integer(), nullable=True),
        sa.Column('language_code', sa.String(length=8), nullable=True),
        sa.Column('conditions', sa.JSON(), nullable=False),
        sa.Column('note', sa.String(length=200), nullable=False),
        sa.Column(
            'outcome', _enum('scan_outcome', 'validated', 'corrected'), nullable=True
        ),
        sa.Column('read_card_id', sa.Integer(), nullable=True),
        sa.Column('read_card_set_id', sa.Integer(), nullable=True),
        sa.Column('read_language_code', sa.String(length=8), nullable=True),
        sa.Column('read_ms', sa.Integer(), nullable=True),
        sa.Column(
            'capture',
            _enum('capture_mode', 'auto', 'shutter', 'camera', 'gallery'),
            nullable=True,
        ),
        sa.Column('zoom', sa.Float(), nullable=True),
        sa.Column('straightened', sa.Float(), nullable=True),
        sa.Column('device', sa.String(length=80), nullable=True),
        sa.Column('browser', sa.String(length=80), nullable=True),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('bytes', sa.Integer(), nullable=False),
        _timestamp('created_at'),
        _timestamp('updated_at'),
        sa.CheckConstraint('bytes > 0', name=op.f('ck_study_photo_bytes_positive')),
        sa.CheckConstraint(
            "(source = 'user-submitted') = (outcome IS NOT NULL)",
            name=op.f('ck_study_photo_outcome_iff_user_submitted'),
        ),
        *(
            sa.ForeignKeyConstraint(
                [column],
                [target],
                name=op.f(f'fk_study_photo_{column}_{target.split(".")[0]}'),
            )
            for column, target in (
                ('user_id', 'user_account.id'),
                ('card_id', 'card.id'),
                ('card_set_id', 'card_set.id'),
                ('language_code', 'language.code'),
                ('read_card_id', 'card.id'),
                ('read_card_set_id', 'card_set.id'),
                ('read_language_code', 'language.code'),
            )
        ),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_study_photo')),
    )
    op.create_index('ix_study_photo_user_id', 'study_photo', ['user_id'])
    op.create_index('ix_study_photo_created_at', 'study_photo', ['created_at'])


def _require_no_study_data() -> None:
    if context.is_offline_mode():
        raise RuntimeError(
            'Migration a7d3f05b9c28 (downgrade) : ce sens ne se rend pas hors '
            "ligne (`--sql`). Il doit d'abord vérifier qu'il n'existe ni photo "
            "d'étude ni compte testeur. Redescendez sur une connexion réelle. "
            'La montée, elle, se rend hors ligne.'
        )
    bind = op.get_bind()
    counts = {
        label: bind.execute(sa.text(sql)).scalar_one()
        for label, sql in LOT22_DATA.items()
    }
    detail = ', '.join(f'{label} : {count}' for label, count in counts.items() if count)
    if detail:
        raise RuntimeError(
            'Migration a7d3f05b9c28 (downgrade) interrompue avant toute '
            f'modification : la base contient des données du Lot 22 ({detail}).'
        )


def upgrade() -> None:
    _rebuild_user_account('user', 'tester', 'admin')
    _create_study_photo()


def downgrade() -> None:
    _require_no_study_data()
    op.drop_index('ix_study_photo_created_at', table_name='study_photo')
    op.drop_index('ix_study_photo_user_id', table_name='study_photo')
    op.drop_table('study_photo')
    _rebuild_user_account('user', 'admin')
