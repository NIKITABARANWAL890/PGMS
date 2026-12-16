"""phase 3 invoices payments and security deposits

Revision ID: 817f4e23abc7
Revises: ff8b22ed6685
Create Date: 2026-12-16 21:10:12.314000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '817f4e23abc7'
down_revision: Union[str, None] = 'ff8b22ed6685'
branch_labels: Union[Sequence[str], None] = None
depends_on: Union[Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('invoices',
    sa.Column('id', sa.UUID(), server_default=sa.text('gen_random_uuid()'), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('pg_id', sa.UUID(), nullable=False),
    sa.Column('invoice_month', sa.Date(), nullable=False),
    sa.Column('total_amount', sa.Numeric(precision=10, scale=2), nullable=False),
    sa.Column('due_date', sa.Date(), nullable=False),
    sa.Column('note', sa.String(length=300), nullable=True),
    sa.Column('created_by', sa.UUID(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('voided_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('void_reason', sa.String(length=300), nullable=True),
    sa.CheckConstraint("invoice_month = date_trunc('month', invoice_month)::date", name='invoices_month_is_first_of_month'),
    sa.CheckConstraint('total_amount > 0', name='invoices_total_amount_check'),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['pg_id'], ['pgs.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_invoices_pg_month', 'invoices', ['pg_id', 'invoice_month'], unique=False)
    op.create_index('idx_invoices_tenant', 'invoices', ['tenant_id'], unique=False)
    op.create_index('uq_invoices_tenant_month', 'invoices', ['tenant_id', 'invoice_month'], unique=True, postgresql_where=sa.text('voided_at IS NULL'))
    op.create_table('security_deposits',
    sa.Column('id', sa.UUID(), server_default=sa.text('gen_random_uuid()'), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('amount', sa.Numeric(precision=10, scale=2), nullable=False),
    sa.Column('method', sa.Enum('upi', 'bank_transfer', 'cash', 'cheque', name='payment_method'), nullable=False),
    sa.Column('collected_on', sa.Date(), nullable=False),
    sa.Column('note', sa.String(length=200), nullable=True),
    sa.Column('recorded_by', sa.UUID(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('reversed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('reversed_by', sa.UUID(), nullable=True),
    sa.Column('reverse_reason', sa.String(length=300), nullable=True),
    sa.CheckConstraint('amount > 0', name='security_deposits_amount_check'),
    sa.ForeignKeyConstraint(['recorded_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['reversed_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_security_deposits_tenant', 'security_deposits', ['tenant_id'], unique=False)
    op.create_table('invoice_items',
    sa.Column('id', sa.UUID(), server_default=sa.text('gen_random_uuid()'), nullable=False),
    sa.Column('invoice_id', sa.UUID(), nullable=False),
    sa.Column('item_type', sa.Enum('rent', 'electricity', 'mess', 'other', name='invoice_item_type'), nullable=False),
    sa.Column('label', sa.String(length=100), nullable=True),
    sa.Column('amount', sa.Numeric(precision=10, scale=2), nullable=False),
    sa.Column('position', sa.Integer(), server_default='0', nullable=False),
    sa.CheckConstraint("item_type = 'other' OR amount >= 0", name='invoice_items_amount_check'),
    sa.ForeignKeyConstraint(['invoice_id'], ['invoices.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_invoice_items_invoice', 'invoice_items', ['invoice_id'], unique=False)
    op.create_table('payments',
    sa.Column('id', sa.UUID(), server_default=sa.text('gen_random_uuid()'), nullable=False),
    sa.Column('invoice_id', sa.UUID(), nullable=False),
    sa.Column('amount', sa.Numeric(precision=10, scale=2), nullable=False),
    sa.Column('method', sa.Enum('upi', 'bank_transfer', 'cash', 'cheque', name='payment_method'), nullable=False),
    sa.Column('paid_on', sa.Date(), nullable=False),
    sa.Column('note', sa.String(length=200), nullable=True),
    sa.Column('recorded_by', sa.UUID(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('reversed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('reversed_by', sa.UUID(), nullable=True),
    sa.Column('reverse_reason', sa.String(length=300), nullable=True),
    sa.CheckConstraint('amount > 0', name='payments_amount_check'),
    sa.ForeignKeyConstraint(['invoice_id'], ['invoices.id'], ),
    sa.ForeignKeyConstraint(['recorded_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['reversed_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('idx_payments_invoice', 'payments', ['invoice_id'], unique=False)


def downgrade() -> None:
    op.drop_index('idx_payments_invoice', table_name='payments')
    op.drop_table('payments')
    op.drop_index('idx_invoice_items_invoice', table_name='invoice_items')
    op.drop_table('invoice_items')
    op.drop_index('idx_security_deposits_tenant', table_name='security_deposits')
    op.drop_table('security_deposits')
    op.drop_index('uq_invoices_tenant_month', table_name='invoices', postgresql_where=sa.text('voided_at IS NULL'))
    op.drop_index('idx_invoices_tenant', table_name='invoices')
    op.drop_index('idx_invoices_pg_month', table_name='invoices')
    op.drop_table('invoices')
    # ### end Alembic commands ###
    # drop_table leaves the enum types behind; a later upgrade would then fail.
    for enum_name in ('payment_method', 'invoice_item_type'):
        op.execute(f'DROP TYPE IF EXISTS {enum_name}')
